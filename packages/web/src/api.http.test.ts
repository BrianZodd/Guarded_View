import { describe, expect, it } from 'vitest';
import type { ProtectedPackage } from '@guarded-view/core';
import { ApiError, createSenderApi, requireEncryptedChannel } from './api.http.ts';

/*
 * WBS 10.5, the Uploader, against a scripted fetch: what each call puts on the wire and how each
 * server answer is reported. The same client against the real gateway is proved in
 * packages/server/src/uploader.test.ts.
 */

/** One request as the client made it. */
interface Sent {
  url: string;
  init: RequestInit;
}

/** A scripted server reply: a status and a JSON body (or nothing). */
type Reply = { status: number; body?: unknown } | 'network-down';

/** A fetch that answers from `replies` in order and records every request. */
function scriptedFetch(replies: Reply[]): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), init: init ?? {} });
    const reply = replies.shift();
    if (!reply) throw new Error('no scripted reply left');
    if (reply === 'network-down') throw new TypeError('fetch failed');
    const text = reply.body === undefined ? '' : JSON.stringify(reply.body);
    return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, text: async () => text } as Response;
  };
  return { fetch: fetchImpl as typeof fetch, sent };
}

/** The ApiError a call fails with, or a test failure if it succeeded. */
async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error('expected the call to fail');
}

const BASE = 'https://192.168.1.20:5173';
const sign = async (nonce: string) => `signed:${nonce}`;
const LOGIN_OK: Reply[] = [{ status: 200, body: { nonce: 'n1' } }, { status: 200, body: { token: 't1', expiresAt: Date.now() + 60_000 } }];

/** A package-shaped value; the client sends it as is and never looks inside. */
const PKG = { id: '9b2f6a1e-3c4d-4e5f-8a6b-7c8d9e0f1a2b', senderId: 'amaurys' } as ProtectedPackage;

describe('uploader (WBS 10.5)', () => {
  it('FR-08: refuses a server that is not HTTPS, except this machine itself', () => {
    expect(() => createSenderApi('http://192.168.1.20:8787')).toThrow();
    expect(() => createSenderApi('http://guarded.example')).toThrow();
    expect(() => createSenderApi('ftp://127.0.0.1')).toThrow();
    // Allowed: HTTPS anywhere, plain HTTP only on loopback.
    expect(() => requireEncryptedChannel(new URL('https://192.168.1.20:5173'))).not.toThrow();
    expect(() => requireEncryptedChannel(new URL('http://127.0.0.1:8787'))).not.toThrow();
    expect(() => requireEncryptedChannel(new URL('http://localhost:8787'))).not.toThrow();
    expect(() => requireEncryptedChannel(new URL('http://[::1]:8787'))).not.toThrow();
  });

  it('FR-14: login signs the server nonce, and later calls carry the token', async () => {
    const { fetch, sent } = scriptedFetch([...LOGIN_OK, { status: 200, body: { users: [] } }]);
    const api = createSenderApi(BASE, fetch);
    await api.login('amaurys', sign);
    await api.users();

    expect(sent.map((s) => s.url)).toEqual([
      `${BASE}/api/auth/challenge/amaurys`, `${BASE}/api/auth/verify`, `${BASE}/api/users`,
    ]);
    expect(JSON.parse(String(sent[1]!.init.body))).toEqual({ id: 'amaurys', nonce: 'n1', signature: 'signed:n1' });
    // The two login steps go without a token; the account list goes with it.
    expect((sent[0]!.init.headers as Record<string, string>)['authorization']).toBe(undefined);
    expect((sent[2]!.init.headers as Record<string, string>)['authorization']).toBe('Bearer t1');
  });

  it('every request refuses redirects, cookies and cached answers', async () => {
    const { fetch, sent } = scriptedFetch([...LOGIN_OK]);
    await createSenderApi(BASE, fetch).login('amaurys', sign);
    for (const { init } of sent) {
      expect(init.redirect).toBe('error');
      expect(init.credentials).toBe('omit');
      expect(init.cache).toBe('no-store');
    }
  });

  it('send posts the package as JSON and checks the server stored that id', async () => {
    const { fetch, sent } = scriptedFetch([...LOGIN_OK, { status: 201, body: { id: PKG.id } }, { status: 201, body: { id: 'another-id' } }]);
    const api = createSenderApi(BASE, fetch);
    await api.login('amaurys', sign);
    await api.send(PKG);
    expect(sent[2]!.url).toBe(`${BASE}/api/packages`);
    expect(sent[2]!.init.method).toBe('POST');
    expect(JSON.parse(String(sent[2]!.init.body))).toEqual(PKG);
    expect((await failure(api.send(PKG))).status).toBe(502);
  });

  it('signed out, or with an expired token, nothing goes on the wire', async () => {
    const neverCalled = scriptedFetch([]);
    const fresh = createSenderApi(BASE, neverCalled.fetch);
    expect((await failure(fresh.send(PKG))).status).toBe(401);
    expect(neverCalled.sent).toEqual([]);

    const expired = scriptedFetch([{ status: 200, body: { nonce: 'n1' } }, { status: 200, body: { token: 't1', expiresAt: Date.now() - 1 } }]);
    const api = createSenderApi(BASE, expired.fetch);
    await api.login('amaurys', sign);
    expect((await failure(api.users())).message).toBe('You are signed out. Sign in again, then try once more.');
    expect(expired.sent).toHaveLength(2);
  });

  it('a 401 from the server ends the session, so the next call does not reuse the token', async () => {
    const { fetch, sent } = scriptedFetch([...LOGIN_OK, { status: 401, body: { error: 'unauthorized' } }]);
    const api = createSenderApi(BASE, fetch);
    await api.login('amaurys', sign);
    expect((await failure(api.users())).status).toBe(401);
    expect((await failure(api.users())).status).toBe(401);
    expect(sent).toHaveLength(3);
  });

  it('NFR-19: each refusal is reported in plain words', async () => {
    const answers: Array<[number, unknown, string]> = [
      [413, { error: 'request body too large' }, 'This is too big to send. Try a smaller photo or a shorter message. Nothing was sent.'],
      [400, { error: 'unknown recipients', unknown: ['bryan', 'fergi'] }, 'The server does not know bryan, fergi. Nothing was sent.'],
      [400, { error: 'iv must be 12 bytes of base64url' }, 'The server refused this request. Nothing was sent.'],
      [403, { error: 'senderId must be the logged-in account' }, 'The server refused this request. Nothing was sent.'],
      [409, { error: 'a package with this id already exists' }, 'This was already sent.'],
      [500, { error: 'internal error' }, 'The server had a problem (error 500). Nothing was sent. Try again in a moment.'],
    ];
    for (const [status, body, message] of answers) {
      const { fetch } = scriptedFetch([...LOGIN_OK, { status, body }]);
      const api = createSenderApi(BASE, fetch);
      await api.login('amaurys', sign);
      const err = await failure(api.send(PKG));
      expect(err.status).toBe(status);
      expect(err.message).toBe(message);
    }
  });

  it('register: a taken name gets the Login screen wording, and no token is sent', async () => {
    const { fetch, sent } = scriptedFetch([{ status: 409, body: { error: 'that name is taken' } }]);
    const err = await failure(createSenderApi(BASE, fetch).register({ id: 'brian', signingKey: { kty: 'EC' }, wrappingKey: { kty: 'RSA' } }));
    expect(err.message).toBe('That name is taken; on a new device pick a new name.');
    expect((sent[0]!.init.headers as Record<string, string>)['authorization']).toBe(undefined);
  });

  it('a wrong key at login and an unreachable server are told apart', async () => {
    const rejected = scriptedFetch([{ status: 200, body: { nonce: 'n1' } }, { status: 401, body: { error: 'verification failed' } }]);
    expect((await failure(createSenderApi(BASE, rejected.fetch).login('amaurys', sign))).message)
      .toBe('Signing in failed: this device’s key was not accepted for that name.');

    const down = scriptedFetch([...LOGIN_OK, 'network-down']);
    const api = createSenderApi(BASE, down.fetch);
    await api.login('amaurys', sign);
    const err = await failure(api.send(PKG));
    expect(err.status).toBe(0);
    expect(err.message).toBe('Could not reach the server. Try again; the same package is never stored twice.');
  });

  it('answers that are not the promised shape are failures, not guesses', async () => {
    const badNonce = scriptedFetch([{ status: 200, body: { nonce: 42 } }]);
    expect((await failure(createSenderApi(BASE, badNonce.fetch).login('amaurys', sign))).status).toBe(502);

    const badUsers = scriptedFetch([...LOGIN_OK, { status: 200, body: { users: [{ id: 'brian' }] } }]);
    const api = createSenderApi(BASE, badUsers.fetch);
    await api.login('amaurys', sign);
    expect((await failure(api.users())).status).toBe(502);
  });

  it('account names are escaped in the challenge path', async () => {
    const { fetch, sent } = scriptedFetch([...LOGIN_OK]);
    await createSenderApi(BASE, fetch).login('a/b?c', sign);
    expect(sent[0]!.url).toBe(`${BASE}/api/auth/challenge/a%2Fb%3Fc`);
  });
});
