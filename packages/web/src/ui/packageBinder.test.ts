// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  decryptContent, fromBase64Url, restrictionDigest,
  type ProtectedPackage, type RestrictionSet,
} from '@guarded-view/core';
import type { LinkedRecipient } from './identityLinker.ts';
import { bindPackage } from './packageBinder.ts';
import { contentBytes, sealComposition } from './seal.ts';

/*
 * WBS 10.4, the Package Binder, with real keys end to end: each recipient unwraps the content key
 * the same way SS1's unwrapContentKey does (raw AES-256-GCM, RSA-OAEP, non-extractable, decrypt
 * only) and decrypts with core's decryptContent, the call the viewer makes.
 */

const RSA_OAEP = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;
const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const ID = '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b';
const utf8 = new TextEncoder();

/** A recipient as the Identity Linker returns them, plus the private key only their device holds. */
async function recipient(id: string): Promise<{ linked: LinkedRecipient; privateKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey(RSA_OAEP, false, ['wrapKey', 'unwrapKey']);
  return { linked: { id, wrappingKey: pair.publicKey }, privateKey: pair.privateKey };
}

/** What a recipient's device does: unwrap its copy of the content key, non-extractable, decrypt only. */
function unwrapFor(pkg: ProtectedPackage, id: string, privateKey: CryptoKey): Promise<CryptoKey> {
  const wrapped = pkg.recipients[id];
  if (!wrapped) throw new Error(`no wrapped key for ${id}`);
  return crypto.subtle.unwrapKey('raw', fromBase64Url(wrapped), privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

/** Seals `text` from amaurys to the given recipients. */
function seal(text: string, recipients: LinkedRecipient[], restrictions: RestrictionSet = ALONE, id = ID) {
  return bindPackage({ senderId: 'amaurys', title: 'Plans', contentType: 'text/plain', plaintext: utf8.encode(text), restrictions, recipients }, id, 1_792_000_000_000);
}

/** True if the promise rejects. */
async function rejects(promise: Promise<unknown>): Promise<boolean> {
  try {
    await promise;
    return false;
  } catch {
    return true;
  }
}

describe('package binder (WBS 10.4)', () => {
  it('FR-08, FR-10, FR-15: every recipient unwraps their own copy of the key and reads the content', async () => {
    const brian = await recipient('brian');
    const fergie = await recipient('fergie');
    const pkg = await seal('Meet at the lab at 5.', [brian.linked, fergie.linked]);

    expect(Object.keys(pkg.recipients).sort()).toEqual(['brian', 'fergie']);
    for (const r of [brian, fergie]) {
      const key = await unwrapFor(pkg, r.linked.id, r.privateKey);
      expect(key.extractable).toBe(false);
      const plain = await decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
      expect(new TextDecoder().decode(plain)).toBe('Meet at the lab at 5.');
    }
  });

  it('NFR-11: the package holds no plaintext and no key in the clear, only ciphertext and wrapped copies', async () => {
    const brian = await recipient('brian');
    const pkg = await seal('a very secret sentence', [brian.linked]);
    const json = JSON.stringify(pkg);
    expect(json.includes('a very secret sentence')).toBe(false);
    // 256-byte RSA-OAEP output per recipient: a wrapped key, not a raw 32-byte AES key.
    expect(fromBase64Url(pkg.recipients['brian']!).length).toBe(256);
    expect(pkg).toEqual({
      id: ID, senderId: 'amaurys', createdAt: 1_792_000_000_000, contentType: 'text/plain', title: 'Plans',
      restrictions: ALONE, restrictionDigest: await restrictionDigest(ALONE),
      iv: pkg.iv, ciphertext: pkg.ciphertext, recipients: pkg.recipients,
    });
  });

  it('FR-09: changing the restrictions or moving the ciphertext to another package id makes it unreadable', async () => {
    const brian = await recipient('brian');
    const pkg = await seal('hi', [brian.linked]);
    const key = await unwrapFor(pkg, 'brian', brian.privateKey);
    const looser: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 5 }] };

    expect(await rejects(decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, looser))).toBe(true);
    expect(await rejects(decryptContent(key, pkg.iv, pkg.ciphertext, '9b2f6a1e-3c4d-4e5f-8a6b-7c8d9e0f1a2b', pkg.restrictions))).toBe(true);
    // The untouched package still opens, so the failures above are the binding at work.
    expect(await rejects(decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions))).toBe(false);
  });

  it('FR-15: one recipient\'s private key cannot unwrap another recipient\'s copy', async () => {
    const brian = await recipient('brian');
    const fergie = await recipient('fergie');
    const pkg = await seal('hi', [brian.linked]);
    expect(await rejects(unwrapFor(pkg, 'brian', fergie.privateKey))).toBe(true);
    expect(pkg.recipients['fergie']).toBe(undefined);
  });

  it('each package gets its own key and nonce, so one package\'s key never opens another', async () => {
    const brian = await recipient('brian');
    const first = await seal('same words', [brian.linked]);
    const second = await seal('same words', [brian.linked]);
    expect(second.iv).not.toBe(first.iv);
    expect(second.ciphertext).not.toBe(first.ciphertext);
    const firstKey = await unwrapFor(first, 'brian', brian.privateKey);
    expect(await rejects(decryptContent(firstKey, second.iv, second.ciphertext, second.id, second.restrictions))).toBe(true);
  });

  it('the plaintext buffer is zeroed after sealing, and also when sealing is refused', async () => {
    const brian = await recipient('brian');
    const sealed = utf8.encode('zero me');
    await bindPackage({ senderId: 'amaurys', title: 'T', contentType: 'text/plain', plaintext: sealed, restrictions: ALONE, recipients: [brian.linked] }, ID);
    expect([...sealed].every((b) => b === 0)).toBe(true);

    const refused = utf8.encode('zero me too');
    expect(await rejects(bindPackage({ senderId: 'amaurys', title: 'T', contentType: 'text/plain', plaintext: refused, restrictions: ALONE, recipients: [] }, ID))).toBe(true);
    expect([...refused].every((b) => b === 0)).toBe(true);
  });

  it('refuses no recipients, a recipient named twice, and an invalid restriction set', async () => {
    const brian = await recipient('brian');
    expect(await rejects(seal('hi', []))).toBe(true);
    expect(await rejects(seal('hi', [brian.linked, brian.linked]))).toBe(true);
    expect(await rejects(seal('hi', [brian.linked], { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 0 }] }))).toBe(true);
  });

  it('binds the validated form of the set: people lists sorted and de-duplicated, as the server will store it', async () => {
    const brian = await recipient('brian');
    const pkg = await seal('hi', [brian.linked], { version: 1, restrictions: [{ type: 'DENY_PEOPLE', people: ['zoe', 'christopher', 'zoe'] }] });
    expect(pkg.restrictions).toEqual({ version: 1, restrictions: [{ type: 'DENY_PEOPLE', people: ['christopher', 'zoe'] }] });
  });

  it('M10: the compose screen\'s result is sealed for its linked recipients and opens as the message typed', async () => {
    const brian = await recipient('brian');
    const pkg = await sealComposition({
      title: 'Plans', content: { kind: 'text', text: 'Meet at the lab at 5.' }, recipients: ['brian'], restrictions: ALONE, linked: [brian.linked],
    }, 'amaurys');
    expect(pkg.senderId).toBe('amaurys');
    expect(pkg.contentType).toBe('text/plain');
    const key = await unwrapFor(pkg, 'brian', brian.privateKey);
    const plain = await decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
    expect(new TextDecoder().decode(plain)).toBe('Meet at the lab at 5.');
  });

  it('content bytes: a message is UTF-8 text/plain, a photo keeps its bytes and type, anything else is refused', async () => {
    const message = await contentBytes({ kind: 'text', text: 'olá' });
    expect(message.contentType).toBe('text/plain');
    expect([...message.bytes]).toEqual([...utf8.encode('olá')]);

    const photo = await contentBytes({ kind: 'image', file: new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }) });
    expect(photo.contentType).toBe('image/png');
    expect([...photo.bytes]).toEqual([1, 2, 3]);

    expect(await rejects(contentBytes({ kind: 'image', file: new File(['x'], 'a.txt', { type: 'text/plain' }) }))).toBe(true);
    expect(await rejects(contentBytes({ kind: 'image', file: new File(['x'], 'a') }))).toBe(true);
    // Chrome's image element cannot show HEIC, so it is never sealed as a photo.
    expect(await rejects(contentBytes({ kind: 'image', file: new File(['x'], 'a.heic', { type: 'image/heic' }) }))).toBe(true);
  });

  it('FR-10: sealing the same composition twice returns the one package, so a retry reuses its id', async () => {
    const brian = await recipient('brian');
    const composition = {
      title: 'Plans', content: { kind: 'image' as const, file: new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' }) },
      recipients: ['brian'], restrictions: ALONE, linked: [brian.linked],
    };
    const first = await sealComposition(composition, 'amaurys');
    const retry = await sealComposition(composition, 'amaurys');
    expect(retry).toBe(first);
    const other = await sealComposition({ ...composition }, 'amaurys');
    expect(other.id).not.toBe(first.id);
  });
});
