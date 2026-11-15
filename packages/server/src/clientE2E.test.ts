import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { decryptContent, fromBase64Url, toBase64Url, type PermitResponse, type PushMessage, type RestrictionSet, type SourceEvent } from '@guarded-view/core';
import { createApiClient } from '../../web/src/api.http.ts';
import type { ApiClient } from '../../web/src/api.ts';
import { linkIdentities } from '../../web/src/ui/identityLinker.ts';
import { bindPackage } from '../../web/src/ui/packageBinder.ts';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';

/**
 * The whole delivery round trip through the web app's real ApiClient and a real gateway, with real
 * device keys and the real Package Binder: send, read, key release to the named recipient only,
 * a refusal reaching the sender, the sender's answer reaching that recipient only, revocation,
 * and the audit log of all of it (claim 1 step 4, FR-15, FR-17, FR-24, FR-25, NFR-12).
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 } as const;
const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

interface Device {
  id: string;
  api: ApiClient;
  wrapping: webcrypto.CryptoKeyPair;
}

/** Registers fresh keys for `id` and returns a signed-in client. */
async function device(base: string, id: string): Promise<Device> {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey(RSA_KEY, true, ['wrapKey', 'unwrapKey']);
  const api = createApiClient(base);
  await api.register({
    id,
    signingKey: await crypto.subtle.exportKey('jwk', signing.publicKey) as { kty: string },
    wrappingKey: await crypto.subtle.exportKey('jwk', wrapping.publicKey) as { kty: string },
  });
  await api.login(id, async (nonce) => toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, signing.privateKey, new TextEncoder().encode(nonce)))));
  return { id, api, wrapping };
}

/** A push channel that is open and greeted before this returns, with a way to wait for the next message. */
async function listen(t: TestContext, who: Device): Promise<{ next(): Promise<PushMessage>; quiet(): Promise<void> }> {
  const queue: PushMessage[] = [];
  const waiting: Array<(m: PushMessage) => void> = [];
  let ready!: () => void;
  const greeted = new Promise<void>((resolve) => { ready = resolve; });
  const stop = who.api.connect((m) => (waiting.shift() ?? ((x: PushMessage) => queue.push(x)))(m), (up) => { if (up) ready(); });
  t.after(stop);
  await greeted;
  return {
    next: () => {
      const m = queue.shift();
      return m ? Promise.resolve(m) : new Promise((resolve) => waiting.push(resolve));
    },
    async quiet() {
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.deepEqual(queue, [], `${who.id} heard something it should not have`);
    },
  };
}

test('FR-15, FR-17, FR-24, FR-25, NFR-12: send, key release, refusal, permit and revoke through the real client, and the audit shows them', { timeout: 30_000 }, async (t) => {
  const gateway = createGateway(openDatabase(':memory:'));
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  const sender = await device(base, 'amaurys');
  const brian = await device(base, 'brian');
  const outsider = await device(base, 'christopher');
  const senderHears = await listen(t, sender);
  const brianHears = await listen(t, brian);
  const outsiderHears = await listen(t, outsider);

  // Send: the sender links the recipient's real wrapping key and seals; the recipient's inbox has it, the outsider's does not.
  const link = await linkIdentities(await sender.api.users(), ['brian'], ALONE);
  assert.ok(link.ok);
  const pkg = await bindPackage({
    senderId: 'amaurys', title: 'Plans', contentType: 'text/plain', plaintext: new TextEncoder().encode('Meet at the lab at 5.'),
    restrictions: ALONE, recipients: link.recipients,
  });
  await sender.api.send(pkg);
  // M4: the stored package is announced to its recipient by id alone, and to no one else.
  assert.deepEqual(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, arrived: true });
  await senderHears.quiet();
  await outsiderHears.quiet();
  assert.deepEqual((await brian.api.inbox()).map((v) => v.id), [pkg.id]);
  assert.deepEqual(await outsider.api.inbox(), []);

  // FR-15: only the named recipient gets the wrapped key, and it opens the content with that device's private key.
  const wrapped = await brian.api.requestKey(pkg.id);
  assert.equal(typeof wrapped, 'string');
  assert.deepEqual(await outsider.api.requestKey(pkg.id), { refused: true, reason: 'NOT_RECIPIENT' });
  const key = await crypto.subtle.unwrapKey('raw', fromBase64Url(wrapped as string), brian.wrapping.privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const view = await brian.api.getPackage(pkg.id);
  assert.equal(new TextDecoder().decode(await decryptContent(key, view.iv, view.ciphertext, view.id, view.restrictions)), 'Meet at the lab at 5.');

  // 726: the recipient's refusal reaches the sender's socket, and nobody else's.
  const refusal: SourceEvent = { kind: 'REFUSED', at: Date.now(), viewerId: 'brian', unmet: ['NUM_VIEWERS'] };
  await brian.api.sendEvent(pkg.id, refusal);
  assert.deepEqual(await senderHears.next(), { channel: 'source', packageId: pkg.id, event: refusal });
  await brianHears.quiet();
  await outsiderHears.quiet();

  // 734-738: the sender's answer reaches that recipient only, and is kept for their next read.
  const permit: PermitResponse = { decision: 'REMOVE', remove: ['NUM_VIEWERS'] };
  await sender.api.respondPermit(pkg.id, 'brian', permit);
  assert.deepEqual(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit, seq: 1 });
  await outsiderHears.quiet();
  await senderHears.quiet();
  assert.deepEqual((await brian.api.getPackage(pkg.id)).permit, permit);

  // FR-24: revoking reaches the recipient at once, and the broker then refuses the key.
  await sender.api.revoke(pkg.id);
  assert.deepEqual(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, revoked: true });
  await outsiderHears.quiet();
  assert.deepEqual(await brian.api.requestKey(pkg.id), { refused: true, reason: 'REVOKED' });

  // FR-17: the sender's audit read holds every step in order; the outsider's holds only their own refused request.
  const rows = await sender.api.audit();
  assert.deepEqual(rows.map((r) => `${r.actorId}:${r.kind}`), [
    'brian:KEY_RELEASED', 'christopher:KEY_REFUSED', 'brian:REFUSED', 'amaurys:PERMIT_RESPONSE', 'amaurys:REVOKED', 'brian:KEY_REFUSED',
  ]);
  assert.deepEqual(rows[5]?.detail, { reason: 'REVOKED' });
  assert.deepEqual((await outsider.api.audit()).map((r) => `${r.actorId}:${r.kind}`), ['christopher:KEY_REFUSED']);
  assert.equal(JSON.stringify(rows).includes(String(wrapped)), false);
});
