import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, type webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { restrictionDigest, toBase64Url, type AuditEntry, type PackageView, type ProtectedPackage, type RestrictionSet } from '@guarded-view/core';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';
import { MAX_PACKAGE_BYTES, storePackage } from './packages.ts';

/**
 * WBS 12.5 (accounts), 12.2 and 12.3 (package store) and 12.4 (revocation), tested through the real
 * gateway: every request below goes over HTTP with a token earned by registering and logging in, so
 * these tests also prove the routes work behind WBS 12.1's gate. Ciphertext here is random bytes;
 * the server never decrypts, so it cannot tell the difference, which is the point (NFR-11).
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]) } as const;
const utf8 = new TextEncoder();

// RSA key generation is slow, so one signing pair and one wrapping pair are made once and shared by
// every test device. Accounts differ by name; the server does not require distinct keys.
const sharedKeys = (async () => {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, true, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey({ ...RSA_KEY, modulusLength: 2048 }, true, ['wrapKey', 'unwrapKey']);
  return {
    signing,
    signingJwk: await crypto.subtle.exportKey('jwk', signing.publicKey),
    wrappingJwk: await crypto.subtle.exportKey('jwk', wrapping.publicKey),
  };
})();

/** Starts a gateway on a free loopback port with its own in-memory database; stops it when the test ends. */
async function start(t: TestContext) {
  const db = openDatabase(':memory:');
  const gateway = createGateway(db);
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  return { db, port, base: `http://127.0.0.1:${port}` };
}

/** One JSON request; `token` adds the Bearer header. */
function call(base: string, method: 'GET' | 'POST', path: string, token?: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

/** Registers `id` through the real route, then logs in with a signed challenge. Returns the token. */
async function join(base: string, id: string): Promise<string> {
  const keys = await sharedKeys;
  const registered = await call(base, 'POST', '/api/identity/register', undefined, { id, signingKey: keys.signingJwk, wrappingKey: keys.wrappingJwk });
  assert.equal(registered.status, 201, `register ${id}`);
  const { nonce } = await (await call(base, 'GET', `/api/auth/challenge/${id}`)).json() as { nonce: string };
  const signature = toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, keys.signing.privateKey, utf8.encode(nonce))));
  const verified = await call(base, 'POST', '/api/auth/verify', undefined, { id, nonce, signature });
  assert.equal(verified.status, 200, `login ${id}`);
  return (await verified.json() as { token: string }).token;
}

const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

/** A sealed package as the sender's device would upload it, with random bytes standing in for ciphertext. */
async function sealed(senderId: string, recipients: string[], overrides: Partial<ProtectedPackage> = {}): Promise<ProtectedPackage> {
  const restrictions = overrides.restrictions ?? ALONE;
  return {
    id: randomUUID(),
    senderId,
    createdAt: Date.now(),
    contentType: 'text/plain',
    title: 'Plans',
    restrictions,
    restrictionDigest: await restrictionDigest(restrictions),
    iv: toBase64Url(randomBytes(12)),
    ciphertext: toBase64Url(randomBytes(64)),
    recipients: Object.fromEntries(recipients.map((r) => [r, toBase64Url(randomBytes(256))])),
    ...overrides,
  };
}

/** A fixed, already-valid package for calling storePackage directly. */
const ROLLBACK_PACKAGE: ProtectedPackage = {
  id: '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b',
  senderId: 'amaurys',
  createdAt: 1_790_000_000_000,
  contentType: 'text/plain',
  title: 'Plans',
  restrictions: ALONE,
  restrictionDigest: 'not checked by storePackage',
  iv: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'AAAAAAAAAAAAAAAAAAAAAAAA',
  recipients: { brian: 'AAAA' },
};

const countRows = (db: DatabaseSync, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

// ---------- WBS 12.5: identity and account service ----------

test('FR-14: a device registers its public keys, logs in with a signed challenge, and appears in the account list', async (t) => {
  const { base, db } = await start(t);
  const keys = await sharedKeys;
  const token = await join(base, 'amaurys');
  await join(base, 'brian');

  const res = await call(base, 'GET', '/api/users', token);
  assert.equal(res.status, 200);
  const { users } = await res.json() as { users: { id: string; wrappingKey: webcrypto.JsonWebKey }[] };
  assert.deepEqual(users.map((u) => u.id), ['amaurys', 'brian']);
  // The wrapping key comes back usable: same modulus, and only public fields.
  assert.equal(users[0]?.wrappingKey.n, keys.wrappingJwk.n);
  assert.deepEqual(Object.keys(users[0]?.wrappingKey ?? {}).sort(), ['alg', 'e', 'kty', 'n']);
  // Only the four public members of the signing key are stored, whatever else the browser exported.
  const stored = db.prepare('SELECT signing_jwk FROM identities WHERE id = ?').get('amaurys') as { signing_jwk: string };
  assert.deepEqual(Object.keys(JSON.parse(stored.signing_jwk) as object).sort(), ['crv', 'kty', 'x', 'y']);
  // The account list is behind the token gate.
  assert.equal((await call(base, 'GET', '/api/users')).status, 401);
});

test('a name that is already taken is refused with 409 and the first registration is kept', async (t) => {
  const { base, db } = await start(t);
  const keys = await sharedKeys;
  await join(base, 'amaurys');
  const before = db.prepare('SELECT signing_jwk, created_at FROM identities WHERE id = ?').get('amaurys');

  // Someone else tries to take the same name with a different key.
  const other = await crypto.subtle.generateKey(ECDSA_KEY, true, ['sign', 'verify']);
  const again = await call(base, 'POST', '/api/identity/register', undefined, {
    id: 'amaurys', signingKey: await crypto.subtle.exportKey('jwk', other.publicKey), wrappingKey: keys.wrappingJwk,
  });
  assert.equal(again.status, 409);
  assert.deepEqual(db.prepare('SELECT signing_jwk, created_at FROM identities WHERE id = ?').get('amaurys'), before);
});

test('registration refuses a private key, the wrong kind of key, a weak RSA key and a bad name, storing nothing', async (t) => {
  const { base, db } = await start(t);
  const keys = await sharedKeys;
  const privateSigning = await crypto.subtle.exportKey('jwk', keys.signing.privateKey);
  const weak = await crypto.subtle.generateKey({ ...RSA_KEY, modulusLength: 1024 }, true, ['wrapKey', 'unwrapKey']);
  const weakJwk = await crypto.subtle.exportKey('jwk', weak.publicKey);
  const good = { id: 'amaurys', signingKey: keys.signingJwk, wrappingKey: keys.wrappingJwk };

  const refused: [string, unknown][] = [
    ['a private signing key', { ...good, signingKey: privateSigning }],
    ['an RSA key where the signing key goes', { ...good, signingKey: keys.wrappingJwk }],
    ['a P-256 key where the wrapping key goes', { ...good, wrappingKey: keys.signingJwk }],
    ['a 1024-bit RSA key', { ...good, wrappingKey: weakJwk }],
    ['a wrapping key declared for another algorithm', { ...good, wrappingKey: { ...keys.wrappingJwk, alg: 'RSA-OAEP' } }],
    ['an uppercase name', { ...good, id: 'Amaurys' }],
    ['an empty name', { ...good, id: '' }],
    ['a name with a slash', { ...good, id: 'a/b' }],
    ['a 65-character name', { ...good, id: 'a'.repeat(65) }],
    ['a missing key', { id: 'amaurys', signingKey: keys.signingJwk }],
    ['an array', [good]],
  ];
  for (const [what, body] of refused) {
    assert.equal((await call(base, 'POST', '/api/identity/register', undefined, body)).status, 400, what);
  }
  assert.equal(countRows(db, 'identities'), 0);
});

// ---------- WBS 12.2 and 12.3: package store ----------

test('FR-08, NFR-11: a package is stored as ciphertext and comes back to its recipient without any wrapped key', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  const recipient = await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);

  const uploaded = await call(base, 'POST', '/api/packages', sender, pkg);
  assert.equal(uploaded.status, 201);
  assert.deepEqual(await uploaded.json(), { id: pkg.id });

  // WBS 12.2: the stored bytes are exactly the bytes that were sent.
  const row = db.prepare('SELECT iv, ciphertext FROM packages WHERE id = ?').get(pkg.id) as { iv: string; ciphertext: string };
  assert.deepEqual({ ...row }, { iv: pkg.iv, ciphertext: pkg.ciphertext });

  // WBS 12.3: the recipient gets the package and its restrictions back unchanged, minus the wrapped keys.
  const fetched = await call(base, 'GET', `/api/packages/${pkg.id}`, recipient);
  assert.equal(fetched.status, 200);
  const view = await fetched.json() as PackageView & { recipients?: unknown };
  const { recipients: _keys, ...withoutKeys } = pkg;
  assert.deepEqual(view, { ...withoutKeys, revoked: false, viewerTotal: 0 });
  assert.equal(view.recipients, undefined);
  // Without a token there is no package at all.
  assert.equal((await call(base, 'GET', `/api/packages/${pkg.id}`)).status, 401);
});

test('FR-09: restrictions that do not match their digest are refused, so a swapped set never gets stored', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');
  // Sealed with "one viewer", then the restrictions are loosened without re-sealing.
  const pkg = await sealed('amaurys', ['brian']);
  const tampered = { ...pkg, restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 5 }] } };

  const res = await call(base, 'POST', '/api/packages', sender, tampered);
  assert.equal(res.status, 400);
  assert.match((await res.json() as { error: string }).error, /restrictionDigest/);
  assert.equal(countRows(db, 'packages'), 0);
});

test('FR-11: an invalid restriction set is refused with the shared validator’s reason', async (t) => {
  const { base } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);

  const noRestrictions = await call(base, 'POST', '/api/packages', sender, { ...pkg, restrictions: { version: 1, restrictions: [] } });
  assert.equal(noRestrictions.status, 400);
  assert.match((await noRestrictions.json() as { error: string }).error, /at least one restriction/);
  const unknownType = await call(base, 'POST', '/api/packages', sender, { ...pkg, restrictions: { version: 1, restrictions: [{ type: 'TELEPATHY' }] } });
  assert.equal(unknownType.status, 400);
});

test('FR-12: a recipient who is not a registered account is refused, and nothing is stored', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');

  const res = await call(base, 'POST', '/api/packages', sender, await sealed('amaurys', ['brian', 'nobody']));
  assert.equal(res.status, 400);
  assert.deepEqual((await res.json() as { unknown: string[] }).unknown, ['nobody']);
  assert.equal(countRows(db, 'packages'), 0);
  assert.equal(countRows(db, 'package_recipients'), 0);
});

test('a sender cannot upload under another account’s name (403)', async (t) => {
  const { base, db } = await start(t);
  await join(base, 'amaurys');
  const brian = await join(base, 'brian');
  // Brian is logged in but the package claims to be from amaurys.
  const res = await call(base, 'POST', '/api/packages', brian, await sealed('amaurys', ['brian']));
  assert.equal(res.status, 403);
  assert.equal(countRows(db, 'packages'), 0);
});

test('FR-15: only the sender and the named recipients can read a package (403); an unknown id is 404', async (t) => {
  const { base } = await start(t);
  const sender = await join(base, 'amaurys');
  const recipient = await join(base, 'brian');
  const outsider = await join(base, 'fergie');
  const pkg = await sealed('amaurys', ['brian']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);

  assert.equal((await call(base, 'GET', `/api/packages/${pkg.id}`, sender)).status, 200);
  assert.equal((await call(base, 'GET', `/api/packages/${pkg.id}`, recipient)).status, 200);
  assert.equal((await call(base, 'GET', `/api/packages/${pkg.id}`, outsider)).status, 403);
  assert.equal((await call(base, 'GET', `/api/packages/${randomUUID()}`, recipient)).status, 404);
});

test('the inbox lists what I received and what I sent, newest first, and nothing else', async (t) => {
  const { base } = await start(t);
  const amaurys = await join(base, 'amaurys');
  const brian = await join(base, 'brian');
  const fergie = await join(base, 'fergie');
  const first = await sealed('amaurys', ['brian'], { title: 'first' });
  const second = await sealed('brian', ['amaurys', 'fergie'], { title: 'second' });
  const third = await sealed('fergie', ['brian'], { title: 'third' });
  assert.equal((await call(base, 'POST', '/api/packages', amaurys, first)).status, 201);
  assert.equal((await call(base, 'POST', '/api/packages', brian, second)).status, 201);
  assert.equal((await call(base, 'POST', '/api/packages', fergie, third)).status, 201);

  const titles = async (token: string) =>
    ((await (await call(base, 'GET', '/api/inbox', token)).json()) as { packages: PackageView[] }).packages.map((p) => p.title);
  assert.deepEqual(await titles(amaurys), ['second', 'first']); // not "third": it was neither sent by nor to amaurys
  assert.deepEqual(await titles(brian), ['third', 'second', 'first']);
  assert.deepEqual(await titles(fergie), ['third', 'second']);
});

test('a package id can be used once: a second upload with the same id is refused with 409', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);
  assert.equal((await call(base, 'POST', '/api/packages', sender, { ...pkg, title: 'replaced' })).status, 409);
  assert.equal((db.prepare('SELECT title FROM packages WHERE id = ?').get(pkg.id) as { title: string }).title, 'Plans');
});

test('malformed package fields are each refused with 400', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);

  const refused: [string, object][] = [
    ['an id that is not a UUID', { ...pkg, id: 'package-1' }],
    ['a nonce of the wrong length', { ...pkg, iv: toBase64Url(randomBytes(8)) }],
    ['ciphertext that is not base64url', { ...pkg, ciphertext: 'not base64url!!!!!!!!!!!!!!' }],
    ['ciphertext shorter than a GCM tag', { ...pkg, ciphertext: 'AAAA' }],
    ['no recipients', { ...pkg, recipients: {} }],
    ['a wrapped key that is not a string', { ...pkg, recipients: { brian: 42 } }],
    ['a content type that is not a MIME type', { ...pkg, contentType: 'photo' }],
    ['a blank title', { ...pkg, title: '   ' }],
    ['a title over 100 characters', { ...pkg, title: 'x'.repeat(101) }],
    ['a timestamp that is not a number', { ...pkg, createdAt: 'yesterday' }],
  ];
  for (const [what, body] of refused) {
    assert.equal((await call(base, 'POST', '/api/packages', sender, body)).status, 400, what);
  }
  assert.equal(countRows(db, 'packages'), 0);
});

test('WBS 12.2: a photo-sized package is accepted past the 1 MiB default, and one over the 16 MiB limit is refused with 413', async (t) => {
  const { base } = await start(t);
  const sender = await join(base, 'amaurys');
  await join(base, 'brian');

  // About 2.7 MB of ciphertext: well past the gateway's 1 MiB default for ordinary requests.
  const photo = await sealed('amaurys', ['brian'], { contentType: 'image/jpeg', ciphertext: toBase64Url(randomBytes(2 * 1024 * 1024)) });
  assert.equal((await call(base, 'POST', '/api/packages', sender, photo)).status, 201);

  const tooBig = await sealed('amaurys', ['brian'], { ciphertext: 'A'.repeat(MAX_PACKAGE_BYTES) });
  assert.equal((await call(base, 'POST', '/api/packages', sender, tooBig)).status, 413);
});

test('WBS 12.3: if writing the delivery records fails, the package row is rolled back with them', async () => {
  const db = openDatabase(':memory:');
  for (const id of ['amaurys', 'brian']) {
    db.prepare('INSERT INTO identities (id, signing_jwk, wrapping_jwk, created_at) VALUES (?, ?, ?, ?)').run(id, '{}', '{}', Date.now());
  }
  // Make the second half of the transaction fail.
  db.exec("CREATE TRIGGER fail_recipients BEFORE INSERT ON package_recipients BEGIN SELECT RAISE(ABORT, 'disk full'); END");

  assert.throws(() => storePackage(db, { ...ROLLBACK_PACKAGE }), /disk full/);
  assert.equal(countRows(db, 'packages'), 0);
  // The database is still usable afterwards: no transaction was left open.
  db.exec('DROP TRIGGER fail_recipients');
  assert.equal(storePackage(db, { ...ROLLBACK_PACKAGE }), 'stored');
  assert.equal(countRows(db, 'package_recipients'), 1);
});

// ---------- WBS 12.4: revocation ----------

test('FR-24: the sender revokes; the recipient’s device is told at once, the package reads revoked, and the audit log records it', { timeout: 10_000 }, async (t) => {
  const { base, db, port } = await start(t);
  const sender = await join(base, 'amaurys');
  const recipient = await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);

  // Brian's device is connected; skip the greeting, then wait for the next message.
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${recipient}`);
  t.after(() => ws.close());
  await new Promise((done) => ws.once('message', done));
  const pushed = new Promise<unknown>((done) => ws.once('message', (data) => done(JSON.parse(data.toString()))));

  assert.equal((await call(base, 'POST', `/api/packages/${pkg.id}/revoke`, sender)).status, 204);
  assert.deepEqual(await pushed, { channel: 'recipient', packageId: pkg.id, revoked: true });

  // A device that was offline finds out on its next fetch.
  const view = await (await call(base, 'GET', `/api/packages/${pkg.id}`, recipient)).json() as PackageView;
  assert.equal(view.revoked, true);
  const audit = db.prepare('SELECT package_id, actor_id, kind FROM audit').all();
  assert.deepEqual(audit.map((r) => ({ ...r })), [{ package_id: pkg.id, actor_id: 'amaurys', kind: 'REVOKED' }]);
});

test('FR-24: only the sender can revoke (403), an unknown package is 404, and revoking twice changes nothing', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  const recipient = await join(base, 'brian');
  const pkg = await sealed('amaurys', ['brian']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);

  assert.equal((await call(base, 'POST', `/api/packages/${pkg.id}/revoke`, recipient)).status, 403);
  assert.equal((await call(base, 'POST', `/api/packages/${randomUUID()}/revoke`, sender)).status, 404);
  assert.equal((db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(pkg.id) as { revoked_at: number | null }).revoked_at, null);

  assert.equal((await call(base, 'POST', `/api/packages/${pkg.id}/revoke`, sender)).status, 204);
  const firstTime = (db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(pkg.id) as { revoked_at: number }).revoked_at;
  assert.equal((await call(base, 'POST', `/api/packages/${pkg.id}/revoke`, sender)).status, 204);
  assert.equal((db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(pkg.id) as { revoked_at: number }).revoked_at, firstTime);
  assert.equal(countRows(db, 'audit'), 1);
});

// ---------- Stage 7: viewer totals and the audit read ----------

test('FR-19, FR-17: a recipient’s viewer total only rises, is kept per recipient, and survives into the next read', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  const brian = await join(base, 'brian');
  const fergie = await join(base, 'fergie');
  const pkg = await sealed('amaurys', ['brian', 'fergie']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);
  const report = (token: string, total: unknown) => call(base, 'POST', `/api/packages/${pkg.id}/viewers`, token, { total });
  const totalFor = async (token: string) => ((await (await call(base, 'GET', `/api/packages/${pkg.id}`, token)).json()) as PackageView).viewerTotal;

  // A report of 2 then a stale 1 leaves 2; the answer is the stored total, not the one sent.
  const first = await report(brian, 2);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { total: 2 });
  assert.deepEqual(await (await report(brian, 1)).json(), { total: 2 });
  assert.equal(await totalFor(brian), 2);
  // Per recipient: fergie's total is untouched, and so is the sender's view.
  assert.equal(await totalFor(fergie), 0);
  assert.equal(await totalFor(sender), 0);
  // Only a rise is written to the audit log; the stale replay leaves no row.
  const rows = db.prepare("SELECT actor_id, detail_json FROM audit WHERE kind = 'VIEWERS'").all() as { actor_id: string; detail_json: string }[];
  assert.deepEqual(rows.map((r) => [r.actor_id, JSON.parse(r.detail_json)]), [['brian', { total: 2 }]]);
});

test('FR-15: only a named recipient may report viewers; the sender, an outsider, an unknown package and a revoked one are refused', async (t) => {
  const { base, db } = await start(t);
  const sender = await join(base, 'amaurys');
  const brian = await join(base, 'brian');
  const outsider = await join(base, 'christopher');
  const pkg = await sealed('amaurys', ['brian']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, pkg)).status, 201);
  const path = `/api/packages/${pkg.id}/viewers`;
  const stored = () => (db.prepare('SELECT viewer_total FROM package_recipients WHERE recipient_id = ?').get('brian') as { viewer_total: number }).viewer_total;

  assert.equal((await call(base, 'POST', path, sender, { total: 1 })).status, 403);
  assert.equal((await call(base, 'POST', path, outsider, { total: 1 })).status, 403);
  assert.equal((await call(base, 'POST', path, undefined, { total: 1 })).status, 401);
  assert.equal((await call(base, 'POST', `/api/packages/${randomUUID()}/viewers`, brian, { total: 1 })).status, 404);
  // Malformed totals and bodies are 400 and store nothing.
  for (const body of [{ total: -1 }, { total: 1.5 }, { total: '2' }, { total: null }, {}, { total: 1, extra: true }, [1]]) {
    assert.equal((await call(base, 'POST', path, brian, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(stored(), 0);

  // Once withdrawn, even the named recipient cannot write.
  assert.equal((await call(base, 'POST', `/api/packages/${pkg.id}/revoke`, sender)).status, 204);
  assert.equal((await call(base, 'POST', path, brian, { total: 3 })).status, 409);
  assert.equal(stored(), 0);
});

test('FR-17, NFR-12: the sender reads every row on their own packages, a recipient only their own actions, nobody else’s data', async (t) => {
  const { base } = await start(t);
  const sender = await join(base, 'amaurys');
  const brian = await join(base, 'brian');
  const fergie = await join(base, 'fergie');
  const outsider = await join(base, 'christopher');
  const mine = await sealed('amaurys', ['brian', 'fergie']);
  const other = await sealed('christopher', ['amaurys']);
  assert.equal((await call(base, 'POST', '/api/packages', sender, mine)).status, 201);
  assert.equal((await call(base, 'POST', '/api/packages', outsider, other)).status, 201);

  await call(base, 'POST', `/api/packages/${mine.id}/key`, brian);
  await call(base, 'POST', `/api/packages/${mine.id}/key`, fergie);
  await call(base, 'POST', `/api/packages/${mine.id}/events`, brian, { kind: 'REFUSED', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
  await call(base, 'POST', `/api/packages/${mine.id}/permit`, sender, { viewerId: 'brian', decision: 'DENY' });
  // The outsider's own key attempt on a package it was not sent.
  await call(base, 'POST', `/api/packages/${mine.id}/key`, outsider);
  // A row on christopher's own package (the sender is no recipient, so refused), which amaurys, a recipient there, must not see.
  await call(base, 'POST', `/api/packages/${other.id}/key`, outsider);

  const read = async (token: string) => ((await (await call(base, 'GET', '/api/audit', token)).json()) as { records: AuditEntry[] }).records;
  const summary = (rows: AuditEntry[]) => rows.map((r) => `${r.packageId === mine.id ? 'mine' : 'other'}:${r.actorId}:${r.kind}`);

  // The sender sees all five rows on their package, oldest first.
  const senderRows = await read(sender);
  assert.deepEqual(summary(senderRows), [
    'mine:brian:KEY_RELEASED', 'mine:fergie:KEY_RELEASED', 'mine:brian:REFUSED', 'mine:amaurys:PERMIT_RESPONSE', 'mine:christopher:KEY_REFUSED',
  ]);
  assert.deepEqual(senderRows.map((r) => r.seq), [...senderRows.map((r) => r.seq)].sort((a, b) => a - b));
  assert.deepEqual(senderRows[3]?.detail, { viewerId: 'brian', decision: 'DENY' });
  // Brian sees only what he did, not fergie's release or the sender's answer.
  assert.deepEqual(summary(await read(brian)), ['mine:brian:KEY_RELEASED', 'mine:brian:REFUSED']);
  assert.deepEqual(summary(await read(fergie)), ['mine:fergie:KEY_RELEASED']);
  // The outsider sees their own two refused key requests and nothing of anyone else's.
  assert.deepEqual(summary(await read(outsider)), ['mine:christopher:KEY_REFUSED', 'other:christopher:KEY_REFUSED']);
  assert.equal((await call(base, 'GET', '/api/audit')).status, 401);
  // No row carries a wrapped key.
  assert.equal(JSON.stringify(senderRows).includes(Object.values(mine.recipients)[0] ?? 'x'), false);
});
