import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { decryptContent, fromBase64Url, toBase64Url, type PackageView, type RestrictionSet } from '@guarded-view/core';
import { createSenderApi, type SenderApi } from '../../web/src/api.http.ts';
import { linkIdentities } from '../../web/src/ui/identityLinker.ts';
import { bindPackage } from '../../web/src/ui/packageBinder.ts';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';

/**
 * The sender's whole path against the real server: the Identity Linker (WBS 10.3) resolves names
 * from the live account list, the Package Binder (10.4) seals on the device, the Uploader (10.5)
 * sends it, and the recipient's device unwraps its copy of the key and reads the content. This is
 * milestone M10's send half with no stand-ins (FR-08, FR-09, FR-12, FR-15).
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 } as const;
const utf8 = new TextEncoder();

/** Starts a gateway on a free loopback port with an in-memory database; stops it when the test ends. */
async function start(t: TestContext): Promise<{ base: string; db: DatabaseSync }> {
  const db = openDatabase(':memory:');
  const gateway = createGateway(db);
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  return { base: `http://127.0.0.1:${port}`, db };
}

/** A device with both key pairs kept (the recipient needs its private wrapping key), signed in. */
interface Device {
  id: string;
  api: SenderApi;
  signing: webcrypto.CryptoKeyPair;
  wrapping: webcrypto.CryptoKeyPair;
}

/** Registers fresh keys for `id` and logs in, through the Uploader. */
async function device(base: string, id: string): Promise<Device> {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey(RSA_KEY, true, ['wrapKey', 'unwrapKey']);
  const api = createSenderApi(base);
  await api.register({
    id,
    signingKey: await crypto.subtle.exportKey('jwk', signing.publicKey) as { kty: string },
    wrappingKey: await crypto.subtle.exportKey('jwk', wrapping.publicKey) as { kty: string },
  });
  await api.login(id, async (nonce) => toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, signing.privateKey, utf8.encode(nonce)))));
  return { id, api, signing, wrapping };
}

/** Logs `device` in with raw fetch (the recipient client is WBS 11.1) and returns its inbox. */
async function inboxOf(base: string, device: Device): Promise<PackageView[]> {
  // The inbox lists summaries; each package is then opened by id, as the app does.
  const { nonce } = await (await fetch(`${base}/api/auth/challenge/${device.id}`)).json() as { nonce: string };
  const signature = toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, device.signing.privateKey, utf8.encode(nonce))));
  const verified = await fetch(`${base}/api/auth/verify`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: device.id, nonce, signature }),
  });
  const { token } = await verified.json() as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  const res = await fetch(`${base}/api/inbox`, { headers });
  const { packages } = await res.json() as { packages: { id: string }[] };
  return Promise.all(packages.map(async (p) => await (await fetch(`${base}/api/packages/${p.id}`, { headers })).json() as PackageView));
}

test('M10, FR-08, FR-09, FR-12, FR-15: linked, sealed and uploaded on the sender, opened by each recipient and nobody else', async (t) => {
  const { base, db } = await start(t);
  const amaurys = await device(base, 'amaurys');
  const brian = await device(base, 'brian');
  const fergie = await device(base, 'fergie');
  const outsider = await device(base, 'christopher');
  const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] }] };

  // 10.3: resolve the chosen names against the live account list.
  const link = await linkIdentities(await amaurys.api.users(), ['brian', 'fergie'], set);
  if (!link.ok) throw new Error(link.problems.join('; '));

  // 10.4: seal on the sender's device. 10.5: upload.
  const pkg = await bindPackage({ senderId: 'amaurys', title: 'Plans', contentType: 'text/plain', plaintext: utf8.encode('Meet at the lab at 5.'), restrictions: set, recipients: link.recipients });
  await amaurys.api.send(pkg);

  for (const reader of [brian, fergie]) {
    const [view] = await inboxOf(base, reader);
    assert.ok(view, `${reader.id} has the package`);
    assert.equal(view.ciphertext, pkg.ciphertext);
    // The key broker route is SS1's (not on this branch), so the wrapped copy is read from the store.
    const row = db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(pkg.id, reader.id) as { wrapped_key: string };
    // Unwrapped exactly as SS1's unwrapContentKey does it: non-extractable, decrypt only.
    const key = await crypto.subtle.unwrapKey('raw', fromBase64Url(row.wrapped_key), reader.wrapping.privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await decryptContent(key, view.iv, view.ciphertext, view.id, view.restrictions);
    assert.equal(new TextDecoder().decode(plain), 'Meet at the lab at 5.');
  }

  // Someone who was not a recipient sees nothing, and brian's copy of the key is useless to them.
  assert.deepEqual(await inboxOf(base, outsider), []);
  const brianCopy = db.prepare("SELECT wrapped_key FROM package_recipients WHERE recipient_id = 'brian'").get() as { wrapped_key: string };
  await assert.rejects(crypto.subtle.unwrapKey('raw', fromBase64Url(brianCopy.wrapped_key), outsider.wrapping.privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, false, ['decrypt']));

  // The server's copy holds no plaintext anywhere.
  const stored = JSON.stringify(db.prepare('SELECT * FROM packages').all());
  assert.equal(stored.includes('Meet at the lab'), false);
});
