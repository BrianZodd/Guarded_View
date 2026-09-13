import { describe, expect, it } from 'vitest';
import {
  bindingAad,
  decryptContent,
  encryptContent,
  fromBase64Url,
  generateContentKey,
  toBase64Url,
} from './crypto.ts';
import type { RestrictionSet } from './restrictions.ts';

const id = '5e2d1b7e-0c4b-4a8f-9d55-1c0f3a2b7e01';
const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const plain = new TextEncoder().encode('Guarded View: private content.');

describe('SS1 content encryption and decryption / Task 9.1', () => {
  it('round-trips text without modifying the caller buffer (FR-08, FR-10, FR-16)', async () => {
    const key = await generateContentKey();
    const original = plain.slice();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    expect(await decryptContent(key, iv, ciphertext, id, set)).toEqual(original);
    expect(plain).toEqual(original);
    expect(fromBase64Url(ciphertext).length).toBe(plain.length + 16);
  });

  it('round-trips binary content larger than one encoding chunk (FR-08, FR-16)', async () => {
    const bytes = new Uint8Array(100_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, bytes, id, set);
    expect(await decryptContent(key, iv, ciphertext, id, set)).toEqual(bytes);
  });

  it('authenticates even an empty content buffer (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, new Uint8Array(), id, set);
    expect(fromBase64Url(ciphertext)).toHaveLength(16);
    expect(await decryptContent(key, iv, ciphertext, id, set)).toHaveLength(0);
  });

  it('refuses to export a generated content key (NFR-11)', async () => {
    const key = await generateContentKey();
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(globalThis.crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });

  it('uses a fresh 12-byte nonce on each encryption (FR-08, FR-10)', async () => {
    const key = await generateContentKey();
    const first = await encryptContent(key, plain, id, set);
    const second = await encryptContent(key, plain, id, set);
    expect(fromBase64Url(first.iv)).toHaveLength(12);
    expect(fromBase64Url(second.iv)).toHaveLength(12);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it('rejects an unrelated decryption key (FR-08, NFR-11)', async () => {
    const key = await generateContentKey();
    const wrongKey = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(wrongKey, iv, ciphertext, id, set)).rejects.toThrow();
  });

  it('rejects changed viewing restrictions (FR-09)', async () => {
    const key = await generateContentKey();
    const changed: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 5 }] };
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(key, iv, ciphertext, id, changed)).rejects.toThrow();
  });

  it('rejects ciphertext moved to a different package ID (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(key, iv, ciphertext, 'another-id', set)).rejects.toThrow();
  });

  it('rejects altered ciphertext and an altered authentication tag (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    const bytes = fromBase64Url(ciphertext);
    for (const index of [0, bytes.length - 1]) {
      const changed = bytes.slice();
      changed[index] = (changed[index] ?? 0) ^ 1;
      await expect(decryptContent(key, iv, toBase64Url(changed), id, set)).rejects.toThrow();
    }
  });

  it('rejects an altered nonce (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    const changed = fromBase64Url(iv);
    changed[0] = (changed[0] ?? 0) ^ 1;
    await expect(decryptContent(key, toBase64Url(changed), ciphertext, id, set)).rejects.toThrow();
  });

  it('rejects malformed encodings, short nonces, and truncated tags (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    for (const invalid of ['a', 'AA==', 'a b', 'a+b/', 'AB']) {
      await expect(decryptContent(key, invalid, ciphertext, id, set)).rejects.toThrow();
      await expect(decryptContent(key, iv, invalid, id, set)).rejects.toThrow();
    }
    await expect(decryptContent(key, toBase64Url(new Uint8Array(11)), ciphertext, id, set))
      .rejects.toThrow('12 bytes');
    await expect(decryptContent(key, iv, toBase64Url(new Uint8Array(15)), id, set))
      .rejects.toThrow('tag');
  });

  it('accepts equivalent restrictions in a different order (FR-09)', async () => {
    const first: RestrictionSet = {
      version: 1,
      restrictions: [{ type: 'NO_EXT_DISPLAY' }, { type: 'NUM_VIEWERS', max: 1 }],
    };
    const reordered: RestrictionSet = { version: 1, restrictions: [...first.restrictions].reverse() };
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, first);
    expect(await decryptContent(key, iv, ciphertext, id, reordered)).toEqual(plain);
  });

  it('matches the existing wire binding and rejects invalid restriction input (FR-09)', async () => {
    expect(new TextDecoder().decode(bindingAad(id, set))).toBe(
      `${id}\n{"restrictions":[{"max":1,"type":"NUM_VIEWERS"}],"version":1}`,
    );
    const key = await generateContentKey();
    await expect(encryptContent(key, plain, id, { version: 1, restrictions: [] })).rejects.toThrow();
    await expect(encryptContent(key, plain, '', set)).rejects.toThrow();
  });

  it('rejects an AES key with the wrong length (FR-08, FR-10)', async () => {
    const shortKey = await globalThis.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt'],
    );
    await expect(encryptContent(shortKey, plain, id, set)).rejects.toThrow('AES-256-GCM');
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(shortKey, iv, ciphertext, id, set)).rejects.toThrow('AES-256-GCM');
  });
});
