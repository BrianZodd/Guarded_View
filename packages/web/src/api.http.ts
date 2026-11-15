import {
  RESTRICTION_TYPES, isFrameJpeg, parseRestrictionSet, parseSaSummary,
  type AccountEntry, type AuditEntry, type DeviceIdentity, type Jwk, type KeyRefusal, type OpenPermitRequest, type PackageSummary, type PackageView, type PermitResponse,
  type ProtectedPackage, type PushMessage, type RestrictionType, type SourceEvent,
} from '@guarded-view/core';
import type { ApiClient } from './api.ts';

/**
 * The real client: every ApiClient method over fetch and one authenticated WebSocket, against the
 * server in packages/server. It registers a device, logs in by signing the server's challenge
 * (FR-14), sends sealed packages (FR-08) and carries the recipient's and the sender's calls. Plain
 * HTTP is refused unless it never leaves the machine, so a package only ever travels over TLS.
 * Everything the server answers is shape-checked here, and an answer that does not fit is a failure,
 * never a guess (NFR-21, NFR-22).
 */

/** The ApiClient methods a sender needs first; kept so the device-identity code can ask for just these. */
export type SenderApi = Pick<ApiClient, 'register' | 'login' | 'users' | 'send'>;

/** What each call was doing, so an error can say what did or did not happen. */
export type Action =
  | 'register' | 'login' | 'users' | 'send' | 'inbox' | 'getPackage' | 'requestKey'
  | 'revoke' | 'sendEvent' | 'reportViewers' | 'respondPermit' | 'audit' | 'openRequests';

/** A failed call, with a message written for the person using the app. `status` 0 means no answer. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Plain HTTP is allowed only to this machine itself: the dev setup has Vite terminate HTTPS for the
// phone and forward to the server on 127.0.0.1 (packages/server/src/index.ts). Browsers make the
// same exception for "secure contexts".
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Throws unless `base` is HTTPS, or HTTP to this machine. */
export function requireEncryptedChannel(base: URL): void {
  if (base.protocol === 'https:') return;
  if (base.protocol === 'http:' && LOOPBACK_HOSTS.has(base.hostname)) return;
  throw new Error(`refusing ${base.origin}: packages are only sent over HTTPS`);
}

/** True for a plain JSON object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The plain-language message for an error answer from the server; the in-memory fake uses the same words. */
export function failureMessage(action: Action, status: number, body: unknown): string {
  const nothingSent = action === 'send' ? ' Nothing was sent.' : '';
  if (status === 401) {
    return action === 'login'
      ? 'Signing in failed: this device’s key was not accepted for that name.'
      : 'You are signed out. Sign in again, then try once more.';
  }
  if (status === 409) {
    // Same wording as the Login screen in BLUEPRINT.md Stage 6 (one device per account).
    if (action === 'register') return 'That name is taken; on a new device pick a new name.';
    if (action === 'sendEvent' || action === 'reportViewers' || action === 'respondPermit') return 'The sender withdrew this.';
    return 'This was already sent.';
  }
  if (status === 413) return `This is too big to send. Try a smaller photo or a shorter message.${nothingSent}`;
  if (status === 404) return 'This item does not exist.';
  if (status === 429 && action === 'send') {
    // storePackage names the recipients that hold the most it keeps for one account.
    const who = isRecord(body) && Array.isArray(body['full']) ? body['full'].join(', ') : 'someone you chose';
    return `${who} cannot take more right now, because their inbox is full. Nothing was sent.`;
  }
  if (status === 400 && action === 'send' && isRecord(body) && Array.isArray(body['unknown'])) {
    // storePackage refuses names that are not accounts, and says which.
    return `The server does not know ${body['unknown'].join(', ')}.${nothingSent}`;
  }
  if (status === 403) {
    if (action === 'getPackage' || action === 'requestKey' || action === 'sendEvent' || action === 'reportViewers') return 'This was not sent to you.';
    if (action === 'revoke') return 'Only the sender can withdraw this.';
    if (action === 'respondPermit') return 'Only the sender can answer this, and only for someone it was sent to.';
  }
  if (status === 400 || status === 403) return `The server refused this request.${nothingSent}`;
  return `The server had a problem (error ${status}).${nothingSent} Try again in a moment.`;
}

/** The answer when the server's reply is not the shape protocol.ts promises; treated as a failure. */
function unexpected(action: Action): ApiError {
  return new ApiError(502, `The server sent an answer this app does not understand.${action === 'send' ? ' The package may not have been stored.' : ''}`);
}

const isRestrictionTypeList = (value: unknown): value is RestrictionType[] =>
  Array.isArray(value) && value.every((t) => (RESTRICTION_TYPES as readonly unknown[]).includes(t));

/** A permit answer in the shape protocol.ts defines, or null. REPLACE sets go through the shared validator. */
function parsePermit(value: unknown): PermitResponse | null {
  if (!isRecord(value)) return null;
  if (value['decision'] === 'DENY') return { decision: 'DENY' };
  if (value['decision'] === 'REMOVE' && isRestrictionTypeList(value['remove'])) return { decision: 'REMOVE', remove: value['remove'] };
  if (value['decision'] === 'REPLACE') {
    try {
      return { decision: 'REPLACE', restrictions: parseRestrictionSet(value['restrictions']) };
    } catch {
      return null;
    }
  }
  return null;
}

/** A viewer event in the shape protocol.ts defines, or null. Only a permit request carries a summary, and maybe a frame. */
function parseSourceEvent(value: unknown): SourceEvent | null {
  if (!isRecord(value) || typeof value['at'] !== 'number' || typeof value['viewerId'] !== 'string') return null;
  const { at, viewerId } = value;
  if (value['kind'] === 'DISPLAYED') return { kind: 'DISPLAYED', at, viewerId };
  const kind = value['kind'];
  if (!isRestrictionTypeList(value['unmet'])) return null;
  if (kind === 'REFUSED' || kind === 'CONCEALED') return { kind, at, viewerId, unmet: value['unmet'] };
  if (kind === 'PERMIT_REQUEST') {
    const summary = parseSaSummary(value['summary']);
    if (!summary) return null;
    const event: SourceEvent = { kind, at, viewerId, unmet: value['unmet'], summary };
    if (value['frameJpeg'] !== undefined) {
      if (!isFrameJpeg(value['frameJpeg'])) return null;
      event.frameJpeg = value['frameJpeg'];
    }
    return event;
  }
  return null;
}

/** One WebSocket frame as a PushMessage, or null for anything else (the greeting, junk, an unknown shape). */
function parsePush(value: unknown): PushMessage | null {
  if (!isRecord(value) || typeof value['packageId'] !== 'string') return null;
  const packageId = value['packageId'];
  if (value['channel'] === 'source') {
    const event = parseSourceEvent(value['event']);
    return event ? { channel: 'source', packageId, event } : null;
  }
  if (value['channel'] === 'recipient') {
    if (value['revoked'] === true) return { channel: 'recipient', packageId, revoked: true };
    if (value['arrived'] === true) return { channel: 'recipient', packageId, arrived: true };
    const permit = parsePermit(value['permit']);
    const seq = value['seq'];
    return permit && typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 1 ? { channel: 'recipient', packageId, permit, seq } : null;
  }
  return null;
}

/** A package as the server returns it to its reader, checked field by field; the restriction set is re-validated. */
function parseView(value: unknown, action: Action): PackageView {
  if (!isRecord(value)) throw unexpected(action);
  const { id, senderId, createdAt, contentType, title, restrictionDigest, iv, ciphertext, revoked, viewerTotal } = value;
  if (typeof id !== 'string' || typeof senderId !== 'string' || typeof createdAt !== 'number' || typeof contentType !== 'string'
    || typeof title !== 'string' || typeof restrictionDigest !== 'string' || typeof iv !== 'string' || typeof ciphertext !== 'string'
    || typeof revoked !== 'boolean' || typeof viewerTotal !== 'number' || !Number.isSafeInteger(viewerTotal) || viewerTotal < 0) {
    throw unexpected(action);
  }
  let restrictions;
  try {
    restrictions = parseRestrictionSet(value['restrictions']);
  } catch {
    throw unexpected(action);
  }
  const view: PackageView = { id, senderId, createdAt, contentType, title, restrictions, restrictionDigest, iv, ciphertext, revoked, viewerTotal };
  if (value['permit'] !== undefined) {
    const permit = parsePermit(value['permit']);
    const seq = value['permitSeq'];
    if (!permit || typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) throw unexpected(action);
    view.permit = permit;
    view.permitSeq = seq;
  }
  return view;
}

/** One inbox line as the server returns it (no ciphertext, no keys), checked field by field. */
function parseSummary(value: unknown): PackageSummary {
  if (!isRecord(value)) throw unexpected('inbox');
  const { id, senderId, createdAt, contentType, title, restrictionDigest, revoked } = value;
  if (typeof id !== 'string' || typeof senderId !== 'string' || typeof createdAt !== 'number' || typeof contentType !== 'string'
    || typeof title !== 'string' || typeof restrictionDigest !== 'string' || typeof revoked !== 'boolean') {
    throw unexpected('inbox');
  }
  try {
    return { id, senderId, createdAt, contentType, title, restrictions: parseRestrictionSet(value['restrictions']), restrictionDigest, revoked };
  } catch {
    throw unexpected('inbox');
  }
}

/** One open permit request, checked field by field. */
function parseOpenRequest(value: unknown): OpenPermitRequest {
  if (!isRecord(value) || typeof value['packageId'] !== 'string' || typeof value['viewerId'] !== 'string'
    || typeof value['at'] !== 'number' || !Number.isSafeInteger(value['at']) || value['at'] < 0 || !isRestrictionTypeList(value['unmet'])) {
    throw unexpected('openRequests');
  }
  return { packageId: value['packageId'], viewerId: value['viewerId'], at: value['at'], unmet: [...value['unmet']] };
}

/** One audit row, checked field by field. */
function parseAuditEntry(value: unknown): AuditEntry {
  if (!isRecord(value) || typeof value['seq'] !== 'number' || typeof value['at'] !== 'number' || typeof value['packageId'] !== 'string'
    || typeof value['actorId'] !== 'string' || typeof value['kind'] !== 'string' || !isRecord(value['detail'])) {
    throw unexpected('audit');
  }
  return {
    seq: value['seq'], at: value['at'], packageId: value['packageId'], actorId: value['actorId'],
    kind: value['kind'] as AuditEntry['kind'], detail: value['detail'],
  };
}

/** Knobs for tests: the WebSocket class and how long to wait between reconnect attempts. */
export interface ApiClientOptions {
  webSocket?: typeof WebSocket;
  /** Delay before each successive reconnect attempt; the last value repeats. Reset by a good connection. */
  reconnectDelaysMs?: readonly number[];
  /** Called whenever the login is lost (a 401, an expired token, a 4401 close), after every push channel was halted. */
  onSessionLost?: () => void;
}

const RECONNECT_DELAYS_MS = [500, 1000, 2000, 5000, 15000] as const;
// The server closes a socket whose token is unknown or expired with this code (push.ts WS_UNAUTHORIZED).
const WS_UNAUTHORIZED = 4401;

/**
 * Builds the client for the server at `base` (in the app, the page's own origin; Vite forwards /api
 * and /ws to the server). `fetchImpl` is replaceable for tests.
 */
export function createApiClient(base: string, fetchImpl: typeof fetch = fetch, options: ApiClientOptions = {}): ApiClient {
  const origin = new URL(base);
  requireEncryptedChannel(origin);
  const delays = options.reconnectDelaysMs?.length ? options.reconnectDelaysMs : RECONNECT_DELAYS_MS;

  // The login token lives only in this closure: never in storage, so it dies with the tab.
  let session: { token: string; expiresAt: number } | null = null;
  // Every open push channel, so losing the session can stop each from reconnecting.
  const channels = new Set<() => void>();

  /** Forgets the login and silences every push channel; the next call has to sign in again. */
  function signOut(): void {
    session = null;
    for (const halt of [...channels]) halt();
    options.onSessionLost?.();
  }

  /** True while a login is held and its token has not run out. */
  const loginGood = (): boolean => session !== null && Date.now() < session.expiresAt;

  /** The token for the next call, or a signed-out error without touching the network. */
  function bearer(): string {
    if (session && loginGood()) return `Bearer ${session.token}`;
    signOut();
    throw new ApiError(401, failureMessage('users', 401, null));
  }

  /** One request: JSON in, the status and parsed JSON out. Only a dead network throws here. */
  async function request(action: Action, method: 'GET' | 'POST', path: string, body?: unknown, withToken = true): Promise<{ status: number; data: unknown }> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (withToken) headers['authorization'] = bearer();
    const init: RequestInit = {
      method,
      headers,
      // No cookies (the token is the only credential), no cached answers, and no redirects, which
      // could otherwise carry the request somewhere this check never saw.
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await fetchImpl(new URL(path, origin), init);
    } catch {
      // A package id is used once, so trying the same package again can never store it twice.
      throw new ApiError(0, action === 'send'
        ? 'Could not reach the server. Try again; the same package is never stored twice.'
        : 'Could not reach the server. Check the connection and try again.');
    }

    // Read the reply; an empty or non-JSON body becomes null.
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    // The server forgot this login (expired or pruned): drop it so the next call asks for a new one.
    if (res.status === 401 && withToken) signOut();
    return { status: res.status, data };
  }

  /** A request that must succeed; any other status becomes an ApiError in plain words (NFR-19). */
  async function call(action: Action, method: 'GET' | 'POST', path: string, body?: unknown, withToken = true): Promise<unknown> {
    const { status, data } = await request(action, method, path, body, withToken);
    if (status < 200 || status >= 300) throw new ApiError(status, failureMessage(action, status, data));
    return data;
  }

  const packagePath = (id: string, tail = '') => `/api/packages/${encodeURIComponent(id)}${tail}`;

  /** The authenticated push channel, with reconnects. Delivers only well-formed messages from the live socket. */
  function connect(onMessage: (m: PushMessage) => void, onStatus?: (connected: boolean) => void): () => void {
    const Socket = options.webSocket ?? globalThis.WebSocket;
    let stopped = false;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    // null until the first answer, so a client that never connects still reports `false` once.
    let up: boolean | null = null;

    const report = (connected: boolean) => {
      if (up === connected) return;
      up = connected;
      onStatus?.(connected);
    };

    /** Ends this channel for good: no more attempts, no more messages. */
    const halt = () => {
      if (stopped) return;
      stopped = true;
      channels.delete(halt);
      clearTimeout(timer);
      const live = socket;
      socket = null;
      live?.close();
      report(false);
    };

    const open = () => {
      if (stopped) return;
      // A WebSocket cannot send headers, so the token rides in the query string (protocol.ts).
      if (!Socket) return halt();
      // A login that ran out while the socket was down is a lost session, not a channel to stop quietly.
      if (session && !loginGood()) return signOut();
      if (!session) return halt();
      const url = new URL('/ws', origin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('token', session.token);
      const mine = new Socket(url);
      socket = mine;
      // Anything from a socket that is no longer the current one is dropped, so a stale or replayed frame cannot act.
      mine.addEventListener('message', (event) => {
        if (socket !== mine || typeof event.data !== 'string') return;
        let frame: unknown;
        try {
          frame = JSON.parse(event.data);
        } catch {
          return;
        }
        // The server greets only an authenticated socket; until then nothing counts as connected.
        if (isRecord(frame) && frame['channel'] === 'system') {
          attempt = 0;
          report(true);
          return;
        }
        const message = parsePush(frame);
        if (message) onMessage(message);
      });
      mine.addEventListener('close', (event) => {
        if (socket !== mine) return;
        socket = null;
        // A dead socket delivers nothing: a permit can only arrive as a message, so a drop can never unlock content.
        report(false);
        if (stopped) return;
        // The server refused the token, or this client's own clock says it has run out: either way the login is gone.
        if (event.code === WS_UNAUTHORIZED || !loginGood()) return signOut();
        timer = setTimeout(open, delays[Math.min(attempt, delays.length - 1)]);
        attempt++;
      });
    };

    channels.add(halt);
    open();
    return halt;
  }

  return {
    async register(identity: DeviceIdentity) {
      await call('register', 'POST', '/api/identity/register', identity, false);
    },

    async login(id, sign) {
      // Step 1: ask for a one-time nonce. Step 2: sign it on this device and trade it for a token.
      const challenge = await call('login', 'GET', `/api/auth/challenge/${encodeURIComponent(id)}`, undefined, false);
      if (!isRecord(challenge) || typeof challenge['nonce'] !== 'string') throw unexpected('login');
      const signature = await sign(challenge['nonce']);
      const issued = await call('login', 'POST', '/api/auth/verify', { id, nonce: challenge['nonce'], signature }, false);
      if (!isRecord(issued) || typeof issued['token'] !== 'string' || typeof issued['expiresAt'] !== 'number') throw unexpected('login');
      session = { token: issued['token'], expiresAt: issued['expiresAt'] };
    },

    async users(): Promise<AccountEntry[]> {
      const data = await call('users', 'GET', '/api/users');
      // Every entry must be an id and a key object; the Identity Linker judges the keys themselves.
      if (!isRecord(data) || !Array.isArray(data['users'])) throw unexpected('users');
      return data['users'].map((entry: unknown) => {
        if (!isRecord(entry) || typeof entry['id'] !== 'string' || !isRecord(entry['wrappingKey'])) throw unexpected('users');
        return { id: entry['id'], wrappingKey: entry['wrappingKey'] as Jwk };
      });
    },

    async send(pkg: ProtectedPackage) {
      // 201 { id } means stored; the id must be the one sent, or something else was stored.
      const data = await call('send', 'POST', '/api/packages', pkg);
      if (!isRecord(data) || data['id'] !== pkg.id) throw unexpected('send');
    },

    async inbox() {
      const data = await call('inbox', 'GET', '/api/inbox');
      if (!isRecord(data) || !Array.isArray(data['packages'])) throw unexpected('inbox');
      return data['packages'].map(parseSummary);
    },

    async getPackage(id) {
      return parseView(await call('getPackage', 'GET', packagePath(id)), 'getPackage');
    },

    async requestKey(id): Promise<string | KeyRefusal> {
      const { status, data } = await request('requestKey', 'POST', packagePath(id, '/key'));
      if (status === 200) {
        if (!isRecord(data) || typeof data['wrappedKey'] !== 'string' || data['wrappedKey'] === '') throw unexpected('requestKey');
        return data['wrappedKey'];
      }
      // A refusal is an answer, not a failure: the viewer shows why (revoked, not sent to you).
      if (status === 403 && isRecord(data) && data['refused'] === true
        && (data['reason'] === 'NOT_RECIPIENT' || data['reason'] === 'REVOKED' || data['reason'] === 'UNKNOWN_PACKAGE')) {
        return { refused: true, reason: data['reason'] };
      }
      throw new ApiError(status, failureMessage('requestKey', status, data));
    },

    async revoke(id) {
      await call('revoke', 'POST', packagePath(id, '/revoke'));
    },

    async sendEvent(id, event) {
      await call('sendEvent', 'POST', packagePath(id, '/events'), event);
    },

    async reportViewers(id, total) {
      const data = await call('reportViewers', 'POST', packagePath(id, '/viewers'), { total });
      if (!isRecord(data) || typeof data['total'] !== 'number' || !Number.isSafeInteger(data['total']) || data['total'] < 0) throw unexpected('reportViewers');
      return data['total'];
    },

    async respondPermit(id, viewerId, permit) {
      await call('respondPermit', 'POST', packagePath(id, '/permit'), { viewerId, ...permit });
    },

    async audit() {
      const data = await call('audit', 'GET', '/api/audit');
      if (!isRecord(data) || !Array.isArray(data['records'])) throw unexpected('audit');
      return data['records'].map(parseAuditEntry);
    },

    async openRequests() {
      const data = await call('openRequests', 'GET', '/api/requests');
      if (!isRecord(data) || !Array.isArray(data['requests'])) throw unexpected('openRequests');
      return data['requests'].map(parseOpenRequest);
    },

    connect,
  };
}

/** The same client under its first name; the sender-only code and its tests keep using it. */
export const createSenderApi = (base: string, fetchImpl: typeof fetch = fetch): ApiClient => createApiClient(base, fetchImpl);
