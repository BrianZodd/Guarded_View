import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import {
  decryptContent, fromBase64Url, toBase64Url,
  type PackageView, type PermitResponse, type PushMessage, type RestrictionSet,
} from '@guarded-view/core';
import { createSenderApi, type SenderApi } from '../../web/src/api.http.ts';
import { linkIdentities } from '../../web/src/ui/identityLinker.ts';
import { bindPackage } from '../../web/src/ui/packageBinder.ts';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';

/**
 * WBS 12.7, backend integration tests: the gateway, the stores, the notification path, the key
 * broker and the update registry (WBS 12.4) together, against the API contract in protocol.ts.
 * Accounts register and log in for real, packages are sealed by the real Package Binder, and every
 * step goes over HTTP or the WebSocket, the way two devices will use the server in the demo.
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 } as const;
const utf8 = new TextEncoder();
const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

/** A gateway on a free loopback port with an in-memory database, stopped when the test ends. */
async function start(t: TestContext): Promise<{ base: string; port: number; db: DatabaseSync }> {
  const db = openDatabase(':memory:');
  const gateway = createGateway(db);
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  return { base: `http://127.0.0.1:${port}`, port, db };
}

/** A device: its account, its uploader client, its keys, and a token for the routes the uploader does not cover yet. */
interface Device {
  id: string;
  api: SenderApi;
  wrapping: webcrypto.CryptoKeyPair;
  token: string;
}

/** Registers fresh keys for `id` through the uploader, logs it in, and takes a second token by raw login. */
async function device(base: string, id: string): Promise<Device> {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey(RSA_KEY, true, ['wrapKey', 'unwrapKey']);
  const sign = async (nonce: string) => toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, signing.privateKey, utf8.encode(nonce))));
  const api = createSenderApi(base);
  await api.register({
    id,
    signingKey: await crypto.subtle.exportKey('jwk', signing.publicKey) as { kty: string },
    wrappingKey: await crypto.subtle.exportKey('jwk', wrapping.publicKey) as { kty: string },
  });
  await api.login(id, sign);
  // The recipient's own client is WBS 14.1's next step, so its calls are made directly here.
  const { nonce } = await (await fetch(`${base}/api/auth/challenge/${id}`)).json() as { nonce: string };
  const verified = await fetch(`${base}/api/auth/verify`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, nonce, signature: await sign(nonce) }),
  });
  const { token } = await verified.json() as { token: string };
  return { id, api, wrapping, token };
}

/** One authenticated JSON request. */
function call(base: string, who: Device, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${who.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Opens `who`'s push socket and returns a way to wait for its next message. */
async function socket(t: TestContext, port: number, who: Device): Promise<{ next(): Promise<PushMessage>; close(): void }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${who.token}`);
  const queue: PushMessage[] = [];
  const waiting: Array<(m: PushMessage) => void> = [];
  let first = true;
  ws.on('message', (bytes) => {
    // The gateway's first frame only confirms the connection.
    if (first) { first = false; return; }
    const message = JSON.parse(bytes.toString()) as PushMessage;
    const resolve = waiting.shift();
    if (resolve) resolve(message);
    else queue.push(message);
  });
  await new Promise<void>((resolve) => ws.once('message', () => resolve()));
  t.after(() => ws.close());
  return {
    next: () => {
      const ready = queue.shift();
      return ready ? Promise.resolve(ready) : new Promise((resolve) => waiting.push(resolve));
    },
    close: () => ws.close(),
  };
}

/** Seals `text` from `from` to `to` with the real Identity Linker and Package Binder, and uploads it. */
async function sendSealed(from: Device, to: string[], text: string, set: RestrictionSet = ALONE): Promise<string> {
  const link = await linkIdentities(await from.api.users(), to, set);
  if (!link.ok) throw new Error(link.problems.join('; '));
  const pkg = await bindPackage({ senderId: from.id, title: 'Plans', contentType: 'text/plain', plaintext: utf8.encode(text), restrictions: set, recipients: link.recipients });
  await from.api.send(pkg);
  return pkg.id;
}

/** The package as `who` sees it. */
async function view(base: string, who: Device, id: string): Promise<PackageView> {
  const res = await call(base, who, 'GET', `/api/packages/${id}`);
  assert.equal(res.status, 200);
  return await res.json() as PackageView;
}

test('WBS 12.7, claim 1 step 4, FR-15, FR-25: refusal, permit request, sender answer, key release and reading, end to end', async (t) => {
  const { base, port } = await start(t);
  const sender = await device(base, 'amaurys');
  const viewer = await device(base, 'brian');
  const id = await sendSealed(sender, ['brian'], 'Meet at the lab at 5.');
  const senderPush = await socket(t, port, sender);
  const viewerPush = await socket(t, port, viewer);

  // 726 and 728: the recipient's device reports the refusal and asks; the sender's device is told at once.
  const at = Date.now();
  for (const kind of ['REFUSED', 'PERMIT_REQUEST'] as const) {
    const event = { kind, at, viewerId: 'brian', unmet: ['NUM_VIEWERS'], ...(kind === 'PERMIT_REQUEST' ? { summary: { at, faceCount: 2, topScore: 0.9 } } : {}) };
    const arrives = senderPush.next();
    assert.equal((await call(base, viewer, 'POST', `/api/packages/${id}/events`, event)).status, 202);
    assert.deepEqual(await arrives, { channel: 'source', packageId: id, event });
  }

  // 734-738: the sender removes the restriction; the recipient's device is told at once.
  const permit: PermitResponse = { decision: 'REMOVE', remove: ['NUM_VIEWERS'] };
  const answered = viewerPush.next();
  assert.equal((await call(base, sender, 'POST', `/api/packages/${id}/permit`, { viewerId: 'brian', ...permit })).status, 202);
  assert.deepEqual(await answered, { channel: 'recipient', packageId: id, permit, seq: 1 });

  // FR-15: the key broker releases only the recipient's own wrapped copy; their private key opens it.
  const keyRes = await call(base, viewer, 'POST', `/api/packages/${id}/key`);
  const { wrappedKey } = await keyRes.json() as { wrappedKey: string };
  const key = await crypto.subtle.unwrapKey('raw', fromBase64Url(wrappedKey), viewer.wrapping.privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pkg = await view(base, viewer, id);
  const plain = await decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
  assert.equal(new TextDecoder().decode(plain), 'Meet at the lab at 5.');

  // The sender's own key request is refused: it is not a recipient of its own package.
  assert.deepEqual(await (await call(base, sender, 'POST', `/api/packages/${id}/key`)).json(), { refused: true, reason: 'NOT_RECIPIENT' });
});

test('WBS 12.4: an answer given while the recipient is offline is kept, replaced by a later one, and shown to that recipient only', async (t) => {
  const { base, db } = await start(t);
  const sender = await device(base, 'amaurys');
  const brian = await device(base, 'brian');
  const fergie = await device(base, 'fergie');
  const id = await sendSealed(sender, ['brian', 'fergie'], 'hi');

  // Nobody has answered yet.
  assert.equal((await view(base, brian, id)).permit, undefined);

  // brian has no socket open; the answer is still accepted and kept for him.
  const removal: PermitResponse = { decision: 'REMOVE', remove: ['NUM_VIEWERS'] };
  const res = await call(base, sender, 'POST', `/api/packages/${id}/permit`, { viewerId: 'brian', ...removal });
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { delivered: 0 });
  assert.deepEqual((await view(base, brian, id)).permit, removal);
  // The inbox is summaries only: no answer and no ciphertext. The package itself carries the answer.
  const { packages } = await (await call(base, brian, 'GET', '/api/inbox')).json() as { packages: Record<string, unknown>[] };
  assert.equal(packages[0]?.['id'], id);
  assert.equal('permit' in packages[0]!, false);
  assert.equal('ciphertext' in packages[0]!, false);

  // A later answer replaces the earlier one (patent 750: a new restriction set to evaluate).
  const replacement: PermitResponse = { decision: 'REPLACE', restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] } };
  await call(base, sender, 'POST', `/api/packages/${id}/permit`, { viewerId: 'brian', ...replacement });
  assert.deepEqual((await view(base, brian, id)).permit, replacement);

  // Each answer belongs to one recipient: fergie and the sender never see brian's.
  assert.equal((await view(base, fergie, id)).permit, undefined);
  assert.equal((await view(base, sender, id)).permit, undefined);

  // A refused answer (not the sender, or not a recipient) stores nothing.
  assert.equal((await call(base, fergie, 'POST', `/api/packages/${id}/permit`, { viewerId: 'brian', decision: 'DENY' })).status, 403);
  assert.equal((await call(base, sender, 'POST', `/api/packages/${id}/permit`, { viewerId: 'christopher', decision: 'DENY' })).status, 403);
  assert.deepEqual((await view(base, brian, id)).permit, replacement);
  const stored = db.prepare('SELECT recipient_id, permit_json FROM package_recipients WHERE package_id = ? ORDER BY recipient_id').all(id) as { recipient_id: string; permit_json: string | null }[];
  assert.deepEqual(stored.map((r) => [r.recipient_id, r.permit_json !== null]), [['brian', true], ['fergie', false]]);
});

test('WBS 12.7, FR-24, FR-17: revocation stops key release, events and answers, and the audit log records the whole exchange', async (t) => {
  const { base, port, db } = await start(t);
  const sender = await device(base, 'amaurys');
  const viewer = await device(base, 'brian');
  const id = await sendSealed(sender, ['brian'], 'hi');
  const viewerPush = await socket(t, port, viewer);

  // A normal exchange first: a refusal, a release.
  await call(base, viewer, 'POST', `/api/packages/${id}/events`, { kind: 'REFUSED', at: 1, viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
  assert.equal((await call(base, viewer, 'POST', `/api/packages/${id}/key`)).status, 200);
  // Kept to check below that no audit record ever carries it.
  const wrapped = (db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ?').get(id) as { wrapped_key: string }).wrapped_key;

  // The sender withdraws it: the recipient's open device is told at once.
  const told = viewerPush.next();
  assert.equal((await call(base, sender, 'POST', `/api/packages/${id}/revoke`)).status, 204);
  assert.deepEqual(await told, { channel: 'recipient', packageId: id, revoked: true });

  // After that, nothing more can happen on it.
  assert.deepEqual(await (await call(base, viewer, 'POST', `/api/packages/${id}/key`)).json(), { refused: true, reason: 'REVOKED' });
  assert.equal((await call(base, viewer, 'POST', `/api/packages/${id}/events`, { kind: 'REFUSED', at: 2, viewerId: 'brian', unmet: [] })).status, 409);
  assert.equal((await call(base, sender, 'POST', `/api/packages/${id}/permit`, { viewerId: 'brian', decision: 'DENY' })).status, 409);
  assert.equal((await view(base, viewer, id)).revoked, true);

  // FR-17: the audit log has every step in order, and no key or content in any record.
  const rows = db.prepare('SELECT kind, actor_id, detail_json FROM audit WHERE package_id = ? ORDER BY seq').all(id) as { kind: string; actor_id: string; detail_json: string }[];
  assert.deepEqual(rows.map((r) => [r.kind, r.actor_id]), [
    ['REFUSED', 'brian'], ['KEY_RELEASED', 'brian'], ['REVOKED', 'amaurys'], ['KEY_REFUSED', 'brian'],
  ]);
  for (const row of rows) assert.equal(row.detail_json.includes(wrapped), false);
});

test('security review (WBS 15.6): withdrawing erases the stored ciphertext and every wrapped key for good', async (t) => {
  const { base, db } = await start(t);
  const sender = await device(base, 'amaurys');
  const brian = await device(base, 'brian');
  await device(base, 'fergie');
  const id = await sendSealed(sender, ['brian', 'fergie'], 'hi');
  const stored = () => ({
    ciphertext: (db.prepare('SELECT ciphertext FROM packages WHERE id = ?').get(id) as { ciphertext: string }).ciphertext,
    keys: (db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ? ORDER BY recipient_id').all(id) as { wrapped_key: string }[]).map((r) => r.wrapped_key),
  });
  // Before: the ciphertext and one wrapped key per recipient are held.
  const before = stored();
  assert.ok(before.ciphertext.length > 0);
  assert.equal(before.keys.filter((k) => k.length > 0).length, 2);

  assert.equal((await call(base, sender, 'POST', `/api/packages/${id}/revoke`)).status, 204);

  // After: nothing that could be decrypted remains on the server, for any recipient.
  assert.deepEqual(stored(), { ciphertext: '', keys: ['', ''] });
  // The recipient still sees that it was withdrawn, and still gets the REVOKED refusal, not an empty key.
  assert.equal((await view(base, brian, id)).revoked, true);
  assert.deepEqual(await (await call(base, brian, 'POST', `/api/packages/${id}/key`)).json(), { refused: true, reason: 'REVOKED' });
});

test('security review (WBS 15.6): a package whose type can carry script is refused and nothing is stored', async (t) => {
  const { base, db } = await start(t);
  const sender = await device(base, 'amaurys');
  await device(base, 'brian');
  const link = await linkIdentities(await sender.api.users(), ['brian'], ALONE);
  if (!link.ok) throw new Error(link.problems.join('; '));
  for (const contentType of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'text/javascript']) {
    const pkg = await bindPackage({ senderId: 'amaurys', title: 'x', contentType, plaintext: utf8.encode('<svg/>'), restrictions: ALONE, recipients: link.recipients });
    const res = await call(base, sender, 'POST', '/api/packages', pkg);
    assert.equal(res.status, 400, contentType);
  }
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM packages').get() as { n: number }).n, 0);
});

test('WBS 12.7: the routes refuse callers who are not part of the package', async (t) => {
  const { base } = await start(t);
  const sender = await device(base, 'amaurys');
  const viewer = await device(base, 'brian');
  const outsider = await device(base, 'christopher');
  const id = await sendSealed(sender, ['brian'], 'hi');
  const event = { kind: 'REFUSED', at: 1, viewerId: 'christopher', unmet: ['NUM_VIEWERS'] };

  assert.equal((await call(base, outsider, 'GET', `/api/packages/${id}`)).status, 403);
  assert.deepEqual(await (await call(base, outsider, 'POST', `/api/packages/${id}/key`)).json(), { refused: true, reason: 'NOT_RECIPIENT' });
  assert.equal((await call(base, outsider, 'POST', `/api/packages/${id}/events`, event)).status, 403);
  // A recipient cannot report an event in someone else's name.
  assert.equal((await call(base, viewer, 'POST', `/api/packages/${id}/events`, event)).status, 403);
  assert.equal((await call(base, viewer, 'POST', `/api/packages/${id}/revoke`)).status, 403);
  // Without a token, nothing on a package answers.
  assert.equal((await fetch(`${base}/api/packages/${id}`)).status, 401);
});
