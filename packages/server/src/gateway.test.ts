import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { webcrypto } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TLSSocket } from 'node:tls';
import { WebSocket } from 'ws';
import { toBase64Url, type PushMessage } from '@guarded-view/core';
import { CHALLENGE_TTL_MS, authenticate, issueChallenge, verifyAndIssueToken } from './auth.ts';
import { openDatabase } from './db.ts';
import { createGateway, type TlsFiles } from './gateway.ts';
import { WS_UNAUTHORIZED } from './push.ts';
import { routes } from './routes.ts';

/**
 * WBS 12.1, the API gateway: token authentication on every protected HTTP route and on /ws (FR-14),
 * and TLS when the gateway listens on the network (FR-08). Each test builds its own gateway on an
 * in-memory database and a free port, so nothing touches the real database or port 8787.
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const utf8 = new TextEncoder();

/** A registered test device: its account id and its signing key pair. */
interface Device {
  id: string;
  keys: webcrypto.CryptoKeyPair;
}

/** Makes a P-256 signing key and registers its public half, the way POST /api/identity/register will. */
async function registerDevice(db: DatabaseSync, id: string): Promise<Device> {
  const keys = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const signingJwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  // The wrapping key is not used by login, so a placeholder JWK is enough here.
  db.prepare('INSERT INTO identities (id, signing_jwk, wrapping_jwk, created_at) VALUES (?, ?, ?, ?)')
    .run(id, JSON.stringify(signingJwk), JSON.stringify({ kty: 'RSA' }), Date.now());
  return { id, keys };
}

/** Signs a nonce exactly as the client will: ECDSA P-256 SHA-256 over its UTF-8 bytes, base64url. */
async function sign(nonce: string, privateKey: webcrypto.CryptoKey): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, privateKey, utf8.encode(nonce))));
}

/** Starts a gateway on a free loopback port and stops it when the test ends. */
async function start(t: TestContext, db: DatabaseSync, tls?: TlsFiles) {
  const gateway = createGateway(db, tls ? { tls } : {});
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  return { ...gateway, port, base: `http://127.0.0.1:${port}` };
}

/** Runs the two-step login over HTTP and returns the token. */
async function login(base: string, device: Device): Promise<string> {
  const { nonce } = await (await fetch(`${base}/api/auth/challenge/${device.id}`)).json() as { nonce: string };
  const signature = await sign(nonce, device.keys.privateKey);
  const res = await fetch(`${base}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: device.id, nonce, signature }),
  });
  assert.equal(res.status, 200);
  return (await res.json() as { token: string }).token;
}

/** Opens a WebSocket and resolves with the first message, or with the close code if it is closed first. */
function connect(url: string): Promise<{ ws: WebSocket; first: { message?: unknown; closeCode?: number } }> {
  return new Promise((done, fail) => {
    const ws = new WebSocket(url);
    ws.once('message', (data) => done({ ws, first: { message: JSON.parse(data.toString()) } }));
    ws.once('close', (code) => done({ ws, first: { closeCode: code } }));
    ws.once('error', fail);
  });
}

/** Resolves with the next close code of an open socket. */
function nextClose(ws: WebSocket): Promise<number> {
  return new Promise((done) => ws.once('close', (code) => done(code)));
}

/** Resolves with the next message on an open socket. */
function nextMessage(ws: WebSocket): Promise<unknown> {
  return new Promise((done) => ws.once('message', (data) => done(JSON.parse(data.toString()))));
}

// Every route protocol.ts says needs a token, with :id filled in so the path is concrete.
const protectedRoutes = routes.filter((r) => r.access === 'token').map((r) => ({ method: r.method, path: r.path.replace(':id', 'p1') }));

test('FR-14: every protected route refuses a request with no token (401, WWW-Authenticate: Bearer)', async (t) => {
  const { base } = await start(t, openDatabase(':memory:'));
  assert.ok(protectedRoutes.length >= 10, 'the table should cover every protected route in protocol.ts');
  for (const { method, path } of protectedRoutes) {
    const res = await fetch(`${base}${path}`, { method });
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer', `${method} ${path}`);
  }
});

test('FR-14: an unknown token, an empty token or another auth scheme is refused with 401', async (t) => {
  const { base } = await start(t, openDatabase(':memory:'));
  for (const authorization of ['Bearer not-a-real-token', 'Bearer ', 'Basic dXNlcjpwYXNz', 'Token abc']) {
    const res = await fetch(`${base}/api/inbox`, { headers: { authorization } });
    assert.equal(res.status, 401, authorization);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer error="invalid_token"', authorization);
  }
});

test('FR-14: an expired token is refused with 401', async (t) => {
  const db = openDatabase(':memory:');
  await registerDevice(db, 'amaurys');
  // A session whose expiry is already in the past.
  db.prepare('INSERT INTO sessions (token, id, expires_at) VALUES (?, ?, ?)').run('old-token', 'amaurys', Date.now() - 1);
  const { base } = await start(t, db);
  const res = await fetch(`${base}/api/inbox`, { headers: { authorization: 'Bearer old-token' } });
  assert.equal(res.status, 401);
});

test('FR-14: challenge, signed nonce and token open the gate to a protected route', async (t) => {
  const db = openDatabase(':memory:');
  const device = await registerDevice(db, 'amaurys');
  const { base } = await start(t, db);

  const token = await login(base, device);
  // The token names the account that signed.
  assert.equal(authenticate(db, `Bearer ${token}`), 'amaurys');
  // Past the gate: the inbox answers (empty for a new account) instead of 401.
  const res = await fetch(`${base}/api/inbox`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { packages: [] });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  // The audit read is past the gate too, and empty for an account with no history.
  const audit = await fetch(`${base}/api/audit`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(audit.status, 200);
  assert.deepEqual(await audit.json(), { records: [] });
});

test('FR-14: a signed nonce works once; replaying it is refused', async (t) => {
  const db = openDatabase(':memory:');
  const device = await registerDevice(db, 'amaurys');
  const { base } = await start(t, db);

  const { nonce } = await (await fetch(`${base}/api/auth/challenge/amaurys`)).json() as { nonce: string };
  const body = JSON.stringify({ id: 'amaurys', nonce, signature: await sign(nonce, device.keys.privateKey) });
  const post = () => fetch(`${base}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 401);
});

test('FR-14: a signature from a key other than the registered one is refused', async (t) => {
  const db = openDatabase(':memory:');
  await registerDevice(db, 'amaurys');
  // An attacker's key that was never registered for "amaurys".
  const intruder = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const nonce = issueChallenge(db, 'amaurys');
  assert.equal(await verifyAndIssueToken(db, 'amaurys', nonce, await sign(nonce, intruder.privateKey)), null);
});

test('FR-14: a nonce issued to one account cannot log in another', async (t) => {
  const db = openDatabase(':memory:');
  await registerDevice(db, 'amaurys');
  const other = await registerDevice(db, 'brian');
  // The nonce belongs to amaurys; brian signs it validly with his own key and claims it.
  const nonce = issueChallenge(db, 'amaurys');
  assert.equal(await verifyAndIssueToken(db, 'brian', nonce, await sign(nonce, other.keys.privateKey)), null);
});

test('FR-14: a challenge older than two minutes is refused', async () => {
  const db = openDatabase(':memory:');
  const device = await registerDevice(db, 'amaurys');
  const issuedAt = Date.now();
  const nonce = issueChallenge(db, 'amaurys', issuedAt);
  const signature = await sign(nonce, device.keys.privateKey);
  assert.equal(await verifyAndIssueToken(db, 'amaurys', nonce, signature, issuedAt + CHALLENGE_TTL_MS + 1), null);
});

test('FR-14: a malformed signature or body is a refusal, not a crash', async (t) => {
  const db = openDatabase(':memory:');
  await registerDevice(db, 'amaurys');
  const { base } = await start(t, db);
  const post = (body: string) => fetch(`${base}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  const nonce = issueChallenge(db, 'amaurys');
  assert.equal((await post(JSON.stringify({ id: 'amaurys', nonce, signature: '%%not base64url%%' }))).status, 401);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('[]')).status, 400);
  assert.equal((await post(JSON.stringify({ id: 7, nonce, signature: 'x' }))).status, 400);
  assert.equal((await post(JSON.stringify({ id: 'amaurys', nonce: 'n', signature: 'x'.repeat(2 * 1024 * 1024) }))).status, 413);
});

test('public routes answer without a token; unknown paths are 404 and wrong methods 405', async (t) => {
  const { base } = await start(t, openDatabase(':memory:'));

  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  const challenge = await fetch(`${base}/api/auth/challenge/amaurys`);
  assert.equal(challenge.status, 200);
  // 32 random bytes are 43 base64url characters.
  assert.equal(((await challenge.json()) as { nonce: string }).nonce.length, 43);
  // Registration is public (it is how a device gets an identity), so an empty request is a 400, not a 401.
  assert.equal((await fetch(`${base}/api/identity/register`, { method: 'POST' })).status, 400);

  assert.equal((await fetch(`${base}/api/nothing-here`)).status, 404);
  const wrongMethod = await fetch(`${base}/api/health`, { method: 'POST' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET');
});

test('FR-14: a WebSocket with a missing or bad token is closed with 4401', async (t) => {
  const { port } = await start(t, openDatabase(':memory:'));
  for (const query of ['', '?token=', '?token=not-a-real-token']) {
    const { first } = await connect(`ws://127.0.0.1:${port}/ws${query}`);
    assert.equal(first.closeCode, WS_UNAUTHORIZED, query || '(no query)');
  }
});

test('FR-14: an authenticated WebSocket gets its own pushes only, and is closed once its session ends', async (t) => {
  const db = openDatabase(':memory:');
  const device = await registerDevice(db, 'amaurys');
  const { base, port, push } = await start(t, db);
  const token = await login(base, device);

  const { ws, first } = await connect(`ws://127.0.0.1:${port}/ws?token=${token}`);
  assert.deepEqual((first.message as { hello?: boolean }).hello, true);

  const message: PushMessage = { channel: 'recipient', packageId: 'p1', revoked: true };
  const received = nextMessage(ws);
  assert.equal(push.pushTo('amaurys', message), 1);
  assert.deepEqual(await received, message);
  // Nobody is connected as brian, so nothing is delivered.
  assert.equal(push.pushTo('brian', message), 0);

  // The session disappears (expired and pruned); the next push closes the socket instead of sending.
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  const closed = nextClose(ws);
  assert.equal(push.pushTo('amaurys', message), 0);
  assert.equal(await closed, WS_UNAUTHORIZED);
});

/**
 * Finds a certificate for the TLS test: GV_TEST_CERT_DIR + GV_TEST_CA if set, otherwise the repo's
 * mkcert files (`npm run certs`) and mkcert's root CA. CI has neither, so the test is skipped there.
 */
function findTestCertificate(): (TlsFiles & { ca: Buffer }) | null {
  const dir = process.env['GV_TEST_CERT_DIR'] ?? resolve(import.meta.dirname, '../../../certs');
  const certFile = resolve(dir, 'dev.pem');
  const keyFile = resolve(dir, 'dev-key.pem');
  let caFile = process.env['GV_TEST_CA'];
  // The repo's own CA is the one that signed dev.pem; mkcert in another shell may name a different root.
  if (!caFile && existsSync(resolve(dir, 'rootCA.pem'))) caFile = resolve(dir, 'rootCA.pem');
  if (!caFile) {
    try {
      caFile = resolve(execFileSync('mkcert', ['-CAROOT']).toString().trim(), 'rootCA.pem');
    } catch {
      return null;
    }
  }
  if (![certFile, keyFile, caFile].every((f) => existsSync(f))) return null;
  return { cert: readFileSync(certFile), key: readFileSync(keyFile), ca: readFileSync(caFile) };
}

const tlsFiles = findTestCertificate();

test(
  'FR-08: in TLS mode the gateway speaks only HTTPS (TLS 1.2 or newer, certificate verified) and still checks tokens',
  { skip: tlsFiles ? false : 'no dev certificate: run `npm run certs` (skipped in CI)' },
  async (t) => {
    const { cert, key, ca } = tlsFiles!;
    const { port } = await start(t, openDatabase(':memory:'), { cert, key });

    /** One HTTPS GET that trusts only the mkcert root, reporting status and negotiated TLS version. */
    const get = (path: string) => new Promise<{ status: number; protocol: string | null; authorized: boolean }>((done, fail) => {
      const req = httpsRequest({ host: 'localhost', port, path, ca }, (res) => {
        const socket = res.socket as TLSSocket;
        res.resume();
        done({ status: res.statusCode ?? 0, protocol: socket.getProtocol(), authorized: socket.authorized });
      });
      req.on('error', fail);
      req.end();
    });

    const health = await get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.authorized, true);
    assert.ok(health.protocol === 'TLSv1.2' || health.protocol === 'TLSv1.3', `negotiated ${health.protocol}`);
    // The token gate is the same over TLS.
    assert.equal((await get('/api/inbox')).status, 401);
    // Plain HTTP to the TLS port gets no answer from the API.
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
  },
);
