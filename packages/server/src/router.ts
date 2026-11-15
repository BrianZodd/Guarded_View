import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { authenticate } from './auth.ts';
import type { Push } from './push.ts';

/**
 * The gateway's front door (WBS 12.1). Every HTTP request is matched to one route, and a route marked
 * `token` runs only after `authenticate` names the caller (FR-14). The gate lives here, once, so a new
 * route cannot forget it. The server stores and routes; it never decides (invariant 6).
 */

/** `public` routes are the ones protocol.ts exempts (health, identity, auth); everything else is `token`. */
export type Access = 'public' | 'token';

/** What a handler gets: the raw request and response, the `:params` from the path, and who is calling. */
export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  db: DatabaseSync;
  /** Sends a message to an account's open WebSockets (used by routes that notify other devices). */
  push: Push;
  params: Record<string, string>;
  /** The authenticated account id on `token` routes; null on `public` routes. */
  accountId: string | null;
}

export type Handler = (ctx: RouteContext) => void | Promise<void>;

/** One line of the route table, e.g. `{ method: 'GET', path: '/api/packages/:id', access: 'token', handler }`. */
export interface Route {
  method: 'GET' | 'POST';
  path: string;
  access: Access;
  handler: Handler;
}

/** A route plus the regular expression its path compiles to. */
interface CompiledRoute extends Route {
  pattern: RegExp;
  paramNames: string[];
}

/** Thrown by handlers to answer with a specific status, e.g. 400 for a bad body. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Bodies above 1 MiB are refused unless a route asks for more (auth bodies are a few hundred bytes).
export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/** Sends a JSON response. `no-store` because tokens and nonces must never sit in a cache. */
export function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  // Status line and headers: JSON content, never cached, plus any extra headers (e.g. WWW-Authenticate).
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  // Body: the value serialized as JSON.
  res.end(JSON.stringify(body));
}

/** Reads and parses a JSON request body, refusing oversized or malformed ones with 413 or 400. */
export function readJson(req: IncomingMessage, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    // Collect the body chunk by chunk; past the limit, keep reading (so the 413 can still be sent) but stop storing.
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    // Whole body received: too big is 413, not JSON is 400, otherwise hand back the parsed value.
    req.on('end', () => {
      if (size > maxBytes) return reject(new HttpError(413, 'request body too large'));
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'body is not valid JSON'));
      }
    });
    // A dropped connection mid-body.
    req.on('error', reject);
  });
}

/**
 * Parses a request target into a URL, or null when it is not an origin-form path. A leading `//` would
 * read as a network-path reference with a host of its own, so it is refused rather than guessed at.
 */
export function parseTarget(target: string | undefined): URL | null {
  if (!target?.startsWith('/') || target.startsWith('//')) return null;
  try {
    return new URL(`http://localhost${target}`);
  } catch {
    return null;
  }
}

/** Turns '/api/packages/:id/key' into a regex that captures `id`. */
function compile(route: Route): CompiledRoute {
  const paramNames: string[] = [];
  // Escape regex characters in each segment, and replace every `:name` segment with a capture group.
  const source = route.path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      paramNames.push(segment.slice(1));
      return '([^/]+)';
    })
    .join('/');
  // Anchor both ends so '/api/packages' does not also match '/api/packages/x'.
  return { ...route, pattern: new RegExp(`^${source}$`), paramNames };
}

/** RFC 6750: a missing token gets a plain Bearer challenge, a bad one says invalid_token. */
function refuse(res: ServerResponse, hadToken: boolean): void {
  const challenge = hadToken ? 'Bearer error="invalid_token"' : 'Bearer';
  json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': challenge });
}

/**
 * Builds the request handler for `http.createServer` / `https.createServer` from a route table.
 * Order per request: find the route (404/405), check the token if the route needs one (401), run it.
 * `getPush` is a function because the WebSocket side can only be attached after the server exists.
 */
export function createHandler(
  db: DatabaseSync, routes: Route[], getPush: () => Push,
): (req: IncomingMessage, res: ServerResponse) => void {
  // Compile every path once at startup rather than on every request.
  const table = routes.map(compile);

  /** The whole request, so that nothing a client sends can throw out of the listener and end the process. */
  function handle(req: IncomingMessage, res: ServerResponse): void {
    // Parse only the path; the host is irrelevant because routing is by path alone.
    const url = parseTarget(req.url);
    if (!url) return json(res, 400, { error: 'malformed request target' });
    const { pathname } = url;
    // Every route whose path matches, whatever its method.
    const pathMatches = table.filter((r) => r.pattern.test(pathname));
    // Of those, the one for this method.
    const route = pathMatches.find((r) => r.method === req.method);

    // No route has this path at all.
    if (pathMatches.length === 0) return json(res, 404, { error: 'not found' });
    // The path exists but not for this method; say which methods it does take.
    if (!route) return json(res, 405, { error: 'method not allowed' }, { allow: pathMatches.map((r) => r.method).join(', ') });

    // The token gate: a protected route never runs without an authenticated account.
    let accountId: string | null = null;
    if (route.access === 'token') {
      accountId = authenticate(db, req.headers.authorization);
      if (!accountId) return refuse(res, req.headers.authorization !== undefined);
    }

    // Pull the `:params` out of the path, decoding things like %40 back to @.
    const values = route.pattern.exec(pathname)?.slice(1) ?? [];
    const params: Record<string, string> = {};
    try {
      route.paramNames.forEach((name, i) => { params[name] = decodeURIComponent(values[i] ?? ''); });
    } catch {
      return json(res, 400, { error: 'malformed path' });
    }

    // Run the handler; an HttpError becomes its status, anything else a generic 500 with no details leaked.
    Promise.resolve()
      .then(() => route.handler({ req, res, db, push: getPush(), params, accountId }))
      .catch((err: unknown) => {
        if (res.headersSent) return res.end();
        if (err instanceof HttpError) return json(res, err.status, { error: err.message });
        console.error('[gateway] handler failed:', err);
        json(res, 500, { error: 'internal error' });
      });
  }

  return (req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      // Last resort: log it and answer 500 if nothing was sent, but never let it reach the event loop.
      console.error('[gateway] request failed:', err);
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
      else res.destroy();
    }
  };
}
