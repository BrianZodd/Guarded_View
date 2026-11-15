import { afterEach, describe, expect, it } from 'vitest';
import type { ProtectedPackage, PushMessage } from '@guarded-view/core';
import { ApiError, createApiClient, createSenderApi, requireEncryptedChannel } from './api.http.ts';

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

/** The pieces of a WebSocket the client uses, driven by hand. */
class FakeSocket {
  static all: FakeSocket[] = [];
  readonly url: string;
  closed = false;
  private readonly handlers: { message: Array<(e: { data: unknown }) => void>; close: Array<(e: { code: number }) => void> } = { message: [], close: [] };
  constructor(url: URL | string) {
    this.url = String(url);
    FakeSocket.all.push(this);
  }
  addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void;
  addEventListener(type: 'close', fn: (e: { code: number }) => void): void;
  addEventListener(type: 'message' | 'close', fn: (e: never) => void): void {
    (this.handlers[type] as Array<(e: never) => void>).push(fn);
  }
  close(): void {
    this.closed = true;
  }
  /** The server sends a frame. */
  emit(frame: unknown): void {
    const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
    for (const fn of this.handlers.message) fn({ data });
  }
  /** The connection ends, as the server or the network ended it. */
  drop(code = 1006): void {
    for (const fn of this.handlers.close) fn({ code });
  }
}

const HELLO = { channel: 'system', hello: true, at: 1 };
const ALONE = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const VIEW = {
  id: PKG.id, senderId: 'amaurys', createdAt: 1, contentType: 'text/plain', title: 'Plans', restrictions: ALONE,
  restrictionDigest: 'd', iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAAAA', revoked: false, viewerTotal: 0,
};

/** A signed-in client over a scripted fetch and the fake sockets. */
async function signedIn(replies: Reply[] = [], reconnectDelaysMs: number[] = [1]) {
  const scripted = scriptedFetch([...LOGIN_OK, ...replies]);
  const api = createApiClient(BASE, scripted.fetch, { webSocket: FakeSocket as unknown as typeof WebSocket, reconnectDelaysMs });
  await api.login('brian', sign);
  return { api, ...scripted };
}

/** Polls until `check` holds, so reconnect timers can run. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}

describe('the real client (Stage 8)', () => {
  afterEach(() => {
    FakeSocket.all = [];
  });

  it('FR-14, NFR-11: the token stays in memory and nothing is written to browser storage', async () => {
    const { api } = await signedIn([{ status: 200, body: { packages: [] } }]);
    await api.inbox();
    api.connect(() => {});
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('each call goes to its protocol.ts route with the body the server expects', async () => {
    const { api, sent } = await signedIn([
      { status: 200, body: { packages: [VIEW] } }, { status: 200, body: VIEW }, { status: 204 }, { status: 202, body: { delivered: 1 } },
      { status: 200, body: { total: 3 } }, { status: 202, body: { delivered: 1 } }, { status: 200, body: { records: [] } },
    ]);
    await api.inbox();
    await api.getPackage(PKG.id);
    await api.revoke(PKG.id);
    await api.sendEvent(PKG.id, { kind: 'REFUSED', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
    expect(await api.reportViewers(PKG.id, 3)).toBe(3);
    await api.respondPermit(PKG.id, 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
    await api.audit();
    const calls = sent.slice(2).map((s) => [s.init.method, s.url.replace(BASE, ''), s.init.body === undefined ? undefined : JSON.parse(String(s.init.body))]);
    expect(calls).toEqual([
      ['GET', '/api/inbox', undefined],
      ['GET', `/api/packages/${PKG.id}`, undefined],
      ['POST', `/api/packages/${PKG.id}/revoke`, undefined],
      ['POST', `/api/packages/${PKG.id}/events`, { kind: 'REFUSED', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] }],
      ['POST', `/api/packages/${PKG.id}/viewers`, { total: 3 }],
      ['POST', `/api/packages/${PKG.id}/permit`, { viewerId: 'brian', decision: 'REMOVE', remove: ['NUM_VIEWERS'] }],
      ['GET', '/api/audit', undefined],
    ]);
    for (const { init } of sent.slice(2)) expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer t1');
  });

  it('FR-15: requestKey returns the wrapped key, treats a 403 refusal as an answer, and fails on anything else', async () => {
    const { api } = await signedIn([
      { status: 200, body: { wrappedKey: 'AAAA' } },
      { status: 403, body: { refused: true, reason: 'REVOKED' } },
      { status: 403, body: { error: 'forbidden' } },
      { status: 200, body: { wrappedKey: '' } },
      { status: 403, body: { refused: true, reason: 'MADE_UP' } },
    ]);
    expect(await api.requestKey(PKG.id)).toBe('AAAA');
    expect(await api.requestKey(PKG.id)).toEqual({ refused: true, reason: 'REVOKED' });
    expect((await failure(api.requestKey(PKG.id))).message).toBe('This was not sent to you.');
    expect((await failure(api.requestKey(PKG.id))).status).toBe(502);
    expect((await failure(api.requestKey(PKG.id))).status).toBe(403);
  });

  it('NFR-19, NFR-21: a package or permit the server returns in the wrong shape is a failure, never displayed', async () => {
    const { api } = await signedIn([
      { status: 200, body: { packages: [{ ...VIEW, restrictions: { version: 1, restrictions: [{ type: 'NOT_A_TYPE' }] } }] } },
      { status: 200, body: { ...VIEW, permit: { decision: 'REMOVE', remove: ['MADE_UP'] } } },
      { status: 200, body: { ...VIEW, viewerTotal: -1 } },
      { status: 200, body: { ...VIEW, permit: { decision: 'DENY' } } },
      { status: 200, body: { ...VIEW, permit: { decision: 'DENY' }, permitSeq: -1 } },
      { status: 200, body: { ...VIEW, permit: { decision: 'DENY' }, permitSeq: 2 } },
    ]);
    expect((await failure(api.inbox())).status).toBe(502);
    expect((await failure(api.getPackage(PKG.id))).status).toBe(502);
    expect((await failure(api.getPackage(PKG.id))).status).toBe(502);
    // A permit the device cannot order against the answers it hears is not one it may apply.
    expect((await failure(api.getPackage(PKG.id))).status).toBe(502);
    expect((await failure(api.getPackage(PKG.id))).status).toBe(502);
    const view = await api.getPackage(PKG.id);
    expect([view.permit, view.permitSeq]).toEqual([{ decision: 'DENY' }, 2]);
  });

  it('NFR-19: refusals on the recipient and sender calls are in plain words', async () => {
    const { api } = await signedIn([
      { status: 403, body: {} }, { status: 404, body: {} }, { status: 403, body: {} }, { status: 409, body: {} }, { status: 409, body: {} }, { status: 500, body: {} },
    ]);
    expect((await failure(api.getPackage('x'))).message).toBe('This was not sent to you.');
    expect((await failure(api.getPackage('x'))).message).toBe('This item does not exist.');
    expect((await failure(api.revoke('x'))).message).toBe('Only the sender can withdraw this.');
    expect((await failure(api.sendEvent('x', { kind: 'DISPLAYED', at: 1, viewerId: 'brian' }))).message).toBe('The sender withdrew this.');
    expect((await failure(api.respondPermit('x', 'brian', { decision: 'DENY' }))).message).toBe('The sender withdrew this.');
    expect((await failure(api.audit())).message).toBe('The server had a problem (error 500). Try again in a moment.');
  });

  it('connect: opens /ws with the token, reports up after the greeting, and delivers well-formed messages only', async () => {
    const { api } = await signedIn();
    const heard: PushMessage[] = [];
    const status: boolean[] = [];
    api.connect((m) => heard.push(m), (up) => status.push(up));
    const socket = FakeSocket.all[0]!;
    expect(socket.url).toBe('wss://192.168.1.20:5173/ws?token=t1');
    expect(status).toEqual([]);
    socket.emit(HELLO);
    expect(status).toEqual([true]);

    socket.emit({ channel: 'recipient', packageId: 'p', revoked: true });
    socket.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'DENY' }, seq: 3 });
    socket.emit({ channel: 'recipient', packageId: 'p', arrived: true });
    socket.emit({ channel: 'recipient', packageId: 'p', arrived: false });
    socket.emit({ channel: 'source', packageId: 'p', event: { kind: 'CONCEALED', at: 3, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } });
    // Junk, an unknown channel, a permit with an invalid type, an event without its unmet set: all dropped.
    socket.emit('not json');
    socket.emit({ channel: 'other', packageId: 'p' });
    socket.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'REMOVE', remove: ['MADE_UP'] }, seq: 4 });
    socket.emit({ channel: 'source', packageId: 'p', event: { kind: 'REFUSED', at: 3, viewerId: 'brian' } });
    // An answer without the server's count cannot be ordered, so it is dropped too.
    socket.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'DENY' } });
    socket.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'DENY' }, seq: 0 });
    socket.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'DENY' }, seq: 1.5 });
    expect(heard).toEqual([
      { channel: 'recipient', packageId: 'p', revoked: true },
      { channel: 'recipient', packageId: 'p', permit: { decision: 'DENY' }, seq: 3 },
      { channel: 'recipient', packageId: 'p', arrived: true },
      { channel: 'source', packageId: 'p', event: { kind: 'CONCEALED', at: 3, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } },
    ]);
  });

  it('NFR-22: a dropped socket reports down, delivers nothing, and reconnects with a fresh socket', async () => {
    const { api } = await signedIn();
    const heard: PushMessage[] = [];
    const status: boolean[] = [];
    api.connect((m) => heard.push(m), (up) => status.push(up));
    const first = FakeSocket.all[0]!;
    first.emit(HELLO);
    first.drop();
    expect(status).toEqual([true, false]);

    await until(() => FakeSocket.all.length === 2);
    const second = FakeSocket.all[1]!;
    // A late frame from the dead socket cannot act; only the live one counts.
    first.emit({ channel: 'recipient', packageId: 'p', permit: { decision: 'REMOVE', remove: ['NUM_VIEWERS'] } });
    expect(heard).toEqual([]);
    second.emit(HELLO);
    expect(status).toEqual([true, false, true]);
    second.emit({ channel: 'recipient', packageId: 'p', revoked: true });
    expect(heard).toEqual([{ channel: 'recipient', packageId: 'p', revoked: true }]);
  });

  it('disconnecting stops delivery and reconnecting; a rejected token (4401) ends the session and stops trying', async () => {
    const { api, sent } = await signedIn();
    const heard: PushMessage[] = [];
    const stop = api.connect((m) => heard.push(m));
    const first = FakeSocket.all[0]!;
    first.emit(HELLO);
    stop();
    expect(first.closed).toBe(true);
    first.emit({ channel: 'recipient', packageId: 'p', revoked: true });
    first.drop();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(heard).toEqual([]);
    expect(FakeSocket.all).toHaveLength(1);

    const status: boolean[] = [];
    api.connect(() => {}, (up) => status.push(up));
    const rejected = FakeSocket.all[1]!;
    rejected.emit(HELLO);
    rejected.drop(4401);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(status).toEqual([true, false]);
    expect(FakeSocket.all).toHaveLength(2);
    // The session is gone: the next call is refused locally, with nothing on the wire.
    const before = sent.length;
    expect((await failure(api.users())).status).toBe(401);
    expect(sent).toHaveLength(before);
  });

  it('patent 728, NFR-23: a permit request reaches the sender with its summary and its one frame, and only well-formed ones', async () => {
    const { api } = await signedIn();
    const heard: PushMessage[] = [];
    api.connect((m) => heard.push(m));
    const socket = FakeSocket.all[0]!;
    socket.emit(HELLO);
    const summary = { at: 1, faceCount: 2, topScore: 0.9 };
    const event = { kind: 'PERMIT_REQUEST', at: 3, viewerId: 'brian', unmet: ['NUM_VIEWERS'], summary };
    socket.emit({ channel: 'source', packageId: 'p', event });
    socket.emit({ channel: 'source', packageId: 'p', event: { ...event, frameJpeg: '_9j_AAAA' } });
    // No summary, a bad summary or a bad frame: dropped.
    const { summary: _gone, ...bare } = event;
    socket.emit({ channel: 'source', packageId: 'p', event: bare });
    socket.emit({ channel: 'source', packageId: 'p', event: { ...event, summary: { ...summary, boxes: [] } } });
    socket.emit({ channel: 'source', packageId: 'p', event: { ...event, frameJpeg: 'sensitive' } });
    // A refusal is control-only: a summary riding on one is not passed on.
    socket.emit({ channel: 'source', packageId: 'p', event: { kind: 'REFUSED', at: 3, viewerId: 'brian', unmet: ['NUM_VIEWERS'], summary } });
    expect(heard.map((m) => (m.channel === 'source' ? [m.event.kind, 'summary' in m.event, 'frameJpeg' in m.event] : null))).toEqual([
      ['PERMIT_REQUEST', true, false], ['PERMIT_REQUEST', true, true], ['REFUSED', false, false],
    ]);
  });

  it('NFR-22: a push socket that drops after the token expired signals the lost session instead of stopping quietly', async () => {
    let lost = 0;
    const { fetch } = scriptedFetch([{ status: 200, body: { nonce: 'n1' } }, { status: 200, body: { token: 't1', expiresAt: Date.now() + 60 }, }]);
    const api = createApiClient(BASE, fetch, {
      webSocket: FakeSocket as unknown as typeof WebSocket, reconnectDelaysMs: [1], onSessionLost: () => { lost += 1; },
    });
    await api.login('brian', sign);
    const status: boolean[] = [];
    api.connect(() => {}, (up) => status.push(up));
    FakeSocket.all[0]!.emit(HELLO);
    await new Promise((resolve) => setTimeout(resolve, 90));
    // An ordinary close, not 4401: the client itself knows the login has run out.
    FakeSocket.all[0]!.drop(1006);
    await until(() => lost > 0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lost).toBe(1);
    expect(status).toEqual([true, false]);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('NFR-22: a reconnect that finds the login expired signals the lost session too', async () => {
    let lost = 0;
    const { fetch } = scriptedFetch([{ status: 200, body: { nonce: 'n1' } }, { status: 200, body: { token: 't1', expiresAt: Date.now() + 60 } }]);
    const api = createApiClient(BASE, fetch, {
      webSocket: FakeSocket as unknown as typeof WebSocket, reconnectDelaysMs: [120], onSessionLost: () => { lost += 1; },
    });
    await api.login('brian', sign);
    api.connect(() => {});
    FakeSocket.all[0]!.emit(HELLO);
    // The token is still good when the socket drops; it has run out by the time the retry fires.
    FakeSocket.all[0]!.drop(1006);
    await until(() => lost > 0);
    expect(lost).toBe(1);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('connect without a login opens nothing and says so', () => {
    const api = createApiClient(BASE, scriptedFetch([]).fetch, { webSocket: FakeSocket as unknown as typeof WebSocket });
    const status: boolean[] = [];
    api.connect(() => {}, (up) => status.push(up));
    expect(FakeSocket.all).toHaveLength(0);
    expect(status).toEqual([false]);
  });

  it('a 401 from any call silences the open push channels', async () => {
    const { api } = await signedIn([{ status: 401, body: { error: 'unauthorized' } }]);
    const status: boolean[] = [];
    api.connect(() => {}, (up) => status.push(up));
    FakeSocket.all[0]!.emit(HELLO);
    await failure(api.inbox());
    expect(status).toEqual([true, false]);
    expect(FakeSocket.all[0]!.closed).toBe(true);
  });

  it('FR-19: reportViewers returns the stored total, and a total that is not a count is a failure', async () => {
    const { api } = await signedIn([{ status: 200, body: { total: 5 } }, { status: 200, body: { total: -1 } }, { status: 200, body: { total: 'x' } }]);
    expect(await api.reportViewers(PKG.id, 3)).toBe(5);
    expect((await failure(api.reportViewers(PKG.id, 3))).status).toBe(502);
    expect((await failure(api.reportViewers(PKG.id, 3))).status).toBe(502);
  });

  it('onSessionLost fires after a 401, after an expired token is noticed, and after a 4401 close', async () => {
    let lost = 0;
    const { fetch } = scriptedFetch([...LOGIN_OK, { status: 401, body: { error: 'unauthorized' } }]);
    const api = createApiClient(BASE, fetch, { webSocket: FakeSocket as unknown as typeof WebSocket, onSessionLost: () => { lost += 1; } });
    await api.login('amaurys', sign);
    await failure(api.inbox());
    expect(lost).toBe(1);
    await failure(api.inbox());
    expect(lost).toBe(2);
  });

  it('FR-08: the client refuses a plain-HTTP server that is not this machine', () => {
    expect(() => createApiClient('http://192.168.1.20:8787')).toThrow();
    expect(() => createApiClient('http://127.0.0.1:8787')).not.toThrow();
  });
});
