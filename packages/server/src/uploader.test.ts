import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, type webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import {
  decryptContent, encryptContent, generateContentKey, restrictionDigest, toBase64Url,
  type PackageView, type ProtectedPackage, type RestrictionSet,
} from '@guarded-view/core';
import { ApiError, createSenderApi, type SenderApi } from '../../web/src/api.http.ts';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';
import { MAX_PACKAGE_BYTES } from './packages.ts';

/**
 * WBS 10.5, the Uploader, end to end: the web client's real code (packages/web/src/api.http.ts)
 * registering, logging in and sending against the real gateway, store and database. Proves a
 * package arrives byte for byte and still decrypts with its restrictions bound (FR-08, FR-09), and
 * that each server refusal reaches the sender in plain words (NFR-19).
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 } as const;
const utf8 = new TextEncoder();
const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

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

/** A device as the app will hold one: its two key pairs, and a client signed in through the uploader. */
interface Device {
  id: string;
  api: SenderApi;
  signing: webcrypto.CryptoKeyPair;
  wrappingJwk: webcrypto.JsonWebKey;
}

/** Signs a login nonce the way the device will: ECDSA P-256 SHA-256 over its UTF-8 bytes, base64url. */
function signer(privateKey: webcrypto.CryptoKey) {
  return async (nonce: string) => toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, privateKey, utf8.encode(nonce))));
}

/** Makes fresh keys for `id`, registers the public halves and logs in, all through the uploader. */
async function device(base: string, id: string): Promise<Device> {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey(RSA_KEY, true, ['wrapKey', 'unwrapKey']);
  const signingJwk = await crypto.subtle.exportKey('jwk', signing.publicKey);
  const wrappingJwk = await crypto.subtle.exportKey('jwk', wrapping.publicKey);
  const api = createSenderApi(base);
  await api.register({ id, signingKey: signingJwk as { kty: string }, wrappingKey: wrappingJwk as { kty: string } });
  await api.login(id, signer(signing.privateKey));
  return { id, api, signing, wrappingJwk };
}

/** A package sealed with core's real AES-256-GCM, restrictions as AAD. Returns the key to check it later. */
async function seal(senderId: string, recipients: string[], text: string): Promise<{ pkg: ProtectedPackage; key: webcrypto.CryptoKey }> {
  const id = randomUUID();
  const key = await generateContentKey();
  const { iv, ciphertext } = await encryptContent(key, utf8.encode(text), id, ALONE);
  // nova: random bytes stand in for each wrapped key until the Package Binder (WBS 10.4) wraps the
  // content key with SS1's helper; the server only stores the value, so it cannot tell the difference.
  const wrapped = Object.fromEntries(recipients.map((r) => [r, toBase64Url(randomBytes(256))]));
  return {
    key,
    pkg: {
      id, senderId, createdAt: Date.now(), contentType: 'text/plain', title: 'Plans',
      restrictions: ALONE, restrictionDigest: await restrictionDigest(ALONE), iv, ciphertext, recipients: wrapped,
    },
  };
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

test('FR-08, FR-09, FR-12, FR-14: the uploader registers, logs in, lists accounts and sends a package that arrives intact', async (t) => {
  const { base } = await start(t);
  const amaurys = await device(base, 'amaurys');
  const brian = await device(base, 'brian');

  // The account list the Identity Linker reads: both accounts, each with the wrapping key it registered.
  const accounts = await amaurys.api.users();
  assert.deepEqual(accounts.map((a) => a.id), ['amaurys', 'brian']);
  const brianEntry = accounts.find((a) => a.id === 'brian');
  assert.equal(brianEntry?.wrappingKey['n'], brian.wrappingJwk.n);
  assert.equal(brianEntry?.wrappingKey['e'], brian.wrappingJwk.e);

  // Send through the uploader.
  const { pkg, key } = await seal('amaurys', ['brian'], 'Meet at the lab at 5.');
  await amaurys.api.send(pkg);

  // The recipient's inbox (read directly; the recipient client is WBS 11.1) has exactly what was sent,
  // minus every wrapped key.
  const login = await fetch(`${base}/api/auth/challenge/brian`);
  const { nonce } = await login.json() as { nonce: string };
  const verified = await fetch(`${base}/api/auth/verify`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'brian', nonce, signature: await signer(brian.signing.privateKey)(nonce) }),
  });
  const { token } = await verified.json() as { token: string };
  const inbox = await fetch(`${base}/api/inbox`, { headers: { authorization: `Bearer ${token}` } });
  const { packages } = await inbox.json() as { packages: { id: string }[] };
  assert.equal(packages.length, 1);
  assert.equal('ciphertext' in packages[0]!, false, 'the inbox lists summaries only');
  const opened = await fetch(`${base}/api/packages/${packages[0]!.id}`, { headers: { authorization: `Bearer ${token}` } });
  const view = await opened.json() as PackageView;
  assert.equal(view.ciphertext, pkg.ciphertext);
  assert.equal(view.iv, pkg.iv);
  assert.deepEqual(view.restrictions, pkg.restrictions);
  assert.equal('recipients' in view, false);

  // FR-09: after the round trip the content still decrypts, and only with the restrictions it was sealed with.
  const plain = await decryptContent(key, view.iv, view.ciphertext, view.id, view.restrictions);
  assert.equal(new TextDecoder().decode(plain), 'Meet at the lab at 5.');
  await assert.rejects(decryptContent(key, view.iv, view.ciphertext, view.id, { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] }));
});

test('NFR-19: the real server\'s refusals reach the sender in plain words, and nothing is stored', async (t) => {
  const { base, db } = await start(t);
  const amaurys = await device(base, 'amaurys');
  await device(base, 'brian');

  // A recipient who is not an account.
  const toNobody = await seal('amaurys', ['brian', 'bryan'], 'hi');
  const unknown = await failure(amaurys.api.send(toNobody.pkg));
  assert.equal(unknown.status, 400);
  assert.equal(unknown.message, 'The server does not know bryan. Nothing was sent.');

  // The same package twice: stored once, then refused.
  const once = await seal('amaurys', ['brian'], 'hi');
  await amaurys.api.send(once.pkg);
  assert.equal((await failure(amaurys.api.send(once.pkg))).message, 'This was already sent.');

  // Sending as somebody else.
  const forged = await seal('brian', ['amaurys'], 'hi');
  assert.equal((await failure(amaurys.api.send(forged.pkg))).status, 403);

  // Bigger than the store accepts.
  const huge = await seal('amaurys', ['brian'], 'hi');
  huge.pkg.ciphertext = 'A'.repeat(MAX_PACKAGE_BYTES);
  const tooBig = await failure(amaurys.api.send(huge.pkg));
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.message, 'This is too big to send. Try a smaller photo or a shorter message. Nothing was sent.');

  // Of the five attempts only the one accepted package is in the store.
  const stored = db.prepare('SELECT id FROM packages').all() as { id: string }[];
  assert.deepEqual(stored.map((row) => row.id), [once.pkg.id]);
});

test('FR-14: a taken name and a wrong key are refused through the uploader', async (t) => {
  const { base } = await start(t);
  const first = await device(base, 'amaurys');

  // A second device cannot take the name (one device per account).
  const other = createSenderApi(base);
  const taken = await failure(other.register({ id: 'amaurys', signingKey: { kty: 'EC' }, wrappingKey: { kty: 'RSA' } }));
  assert.equal(taken.status, 400); // keys are checked before the name, so a bad key is refused first
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const takenAgain = await failure(other.register({
    id: 'amaurys',
    signingKey: await crypto.subtle.exportKey('jwk', signing.publicKey) as { kty: string },
    wrappingKey: first.wrappingJwk as { kty: string },
  }));
  assert.equal(takenAgain.message, 'That name is taken; on a new device pick a new name.');

  // Logging in as amaurys with a key that is not amaurys's.
  const wrongKey = await failure(other.login('amaurys', signer(signing.privateKey)));
  assert.equal(wrongKey.status, 401);
  assert.equal(wrongKey.message, 'Signing in failed: this device’s key was not accepted for that name.');
  // Still signed out, so nothing is sent.
  assert.equal((await failure(other.users())).status, 401);
});
