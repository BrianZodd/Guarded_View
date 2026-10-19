import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import type { DatabaseSync } from 'node:sqlite';
import { attachPush, type Push } from './push.ts';
import { createHandler } from './router.ts';
import { routes } from './routes.ts';

/**
 * Assembles the API gateway (WBS 12.1): one server, HTTP routes behind the token gate and `/ws`
 * behind the same check. Kept apart from index.ts so tests can build one without listening on a
 * real port or opening the real database.
 */

/** Certificate and private key in PEM form, e.g. the mkcert files in `certs/`. */
export interface TlsFiles {
  cert: string | Buffer;
  key: string | Buffer;
}

export interface GatewayOptions {
  /** When present the gateway speaks HTTPS/WSS only; when absent, plain HTTP for use behind Vite. */
  tls?: TlsFiles;
}

export interface Gateway {
  server: HttpServer | HttpsServer;
  push: Push;
}

/** Builds (but does not start) the gateway server. Call `server.listen(...)` to open it. */
export function createGateway(db: DatabaseSync, options: GatewayOptions = {}): Gateway {
  // One request handler for every route, with the token gate inside it. It reads `push` when a
  // request arrives, by which time the line at the bottom has filled it in.
  let push: Push | undefined;
  const handler = createHandler(db, routes, () => {
    if (!push) throw new Error('push is not attached yet');
    return push;
  });
  // TLS mode: HTTPS with the given certificate and nothing older than TLS 1.2 accepted.
  // Plain mode: HTTP, which index.ts only ever binds to 127.0.0.1 behind Vite's HTTPS.
  const server = options.tls
    ? createHttpsServer({ cert: options.tls.cert, key: options.tls.key, minVersion: 'TLSv1.2' }, handler)
    : createHttpServer(handler);
  // Put the authenticated WebSocket endpoint on the same server and port.
  push = attachPush(server, db);
  return { server, push };
}
