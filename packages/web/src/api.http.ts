import type { AccountEntry, DeviceIdentity, Jwk, ProtectedPackage } from '@guarded-view/core';
import type { ApiClient } from './api.ts';

/**
 * WBS 10.5, the Uploader: the sender's half of the real client, over fetch. It registers a device,
 * logs in by signing the server's challenge (FR-14), reads the account list for the Identity Linker,
 * and sends a sealed package (FR-08). Plain HTTP is refused unless it never leaves the machine, so a
 * package only ever travels over TLS. The recipient's methods join this file with WBS 11.1.
 */

/** The four ApiClient methods a sender needs. */
export type SenderApi = Pick<ApiClient, 'register' | 'login' | 'users' | 'send'>;

/** What each call was doing, so an error can say what did or did not happen. */
type Action = 'register' | 'login' | 'users' | 'send';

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

/** The plain-language message for an error answer from the server. */
function explain(action: Action, status: number, body: unknown): string {
  const nothingSent = action === 'send' ? ' Nothing was sent.' : '';
  if (status === 401) {
    return action === 'login'
      ? 'Signing in failed: this device’s key was not accepted for that name.'
      : 'You are signed out. Sign in again, then try once more.';
  }
  if (status === 409) {
    // Same wording as the Login screen in BLUEPRINT.md Stage 6 (one device per account).
    return action === 'register' ? 'That name is taken; on a new device pick a new name.' : 'This was already sent.';
  }
  if (status === 413) return `This is too big to send. Try a smaller photo or a shorter message.${nothingSent}`;
  if (status === 400 && action === 'send' && isRecord(body) && Array.isArray(body['unknown'])) {
    // storePackage refuses names that are not accounts, and says which.
    return `The server does not know ${body['unknown'].join(', ')}.${nothingSent}`;
  }
  if (status === 400 || status === 403) return `The server refused this request.${nothingSent}`;
  return `The server had a problem (error ${status}).${nothingSent} Try again in a moment.`;
}

/** The answer when the server's reply is not the shape protocol.ts promises; treated as a failure. */
function unexpected(action: Action): ApiError {
  return new ApiError(502, `The server sent an answer this app does not understand.${action === 'send' ? ' The package may not have been stored.' : ''}`);
}

/**
 * Builds the sender's client for the server at `base` (in the app, the page's own origin; Vite
 * forwards /api to the server). `fetchImpl` is replaceable for tests.
 */
export function createSenderApi(base: string, fetchImpl: typeof fetch = fetch): SenderApi {
  const origin = new URL(base);
  requireEncryptedChannel(origin);

  // The login token lives only in this closure: never in storage, so it dies with the tab.
  let session: { token: string; expiresAt: number } | null = null;

  /** The token for the next call, or a signed-out error without touching the network. */
  function bearer(): string {
    if (session && Date.now() < session.expiresAt) return `Bearer ${session.token}`;
    session = null;
    throw new ApiError(401, explain('users', 401, null));
  }

  /** One request: JSON in, JSON out, errors turned into ApiErrors. */
  async function call(action: Action, method: 'GET' | 'POST', path: string, body?: unknown, withToken = true): Promise<unknown> {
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
    if (!res.ok) {
      // The server forgot this login (expired or pruned): drop it so the next call asks for a new one.
      if (res.status === 401) session = null;
      throw new ApiError(res.status, explain(action, res.status, data));
    }
    return data;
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
  };
}
