// @vitest-environment node
import { expect, it } from 'vitest';
import { toBase64Url, encryptContent } from '@guarded-view/core';
import { unwrapContentKey } from './unwrap.ts';
import { armGate, disarmGate, release } from './keyGate.ts';

it('FR-15, FR-16: wrapped key becomes non-extractable and decrypts only through an allowing gate', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, false, ['wrapKey', 'unwrapKey']);
  // Sender-side temporary extractability is needed for WebCrypto wrapKey; never used by the gate.
  const senderKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const wrapped = toBase64Url(new Uint8Array(await crypto.subtle.wrapKey('raw', senderKey, pair.publicKey, 'RSA-OAEP')));
  const key = await unwrapContentKey(wrapped, pair.privateKey);
  expect(key.extractable).toBe(false);
  expect(key.usages).toEqual(['decrypt']);
  await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  const restrictions = { version: 1 as const, restrictions: [{ type: 'NUM_VIEWERS' as const, max: 1 }] };
  const encrypted = await encryptContent(senderKey, new TextEncoder().encode('secret'), 'p1', restrictions);
  armGate(key);
  try {
    const pkg = { ...encrypted, id: 'p1', contentType: 'text/plain', restrictions };
    const decision = { at: Date.now(), allow: false, verdicts: [], unmet: [], latencyMs: 0 };
    await expect(release(pkg, decision)).rejects.toThrow();
    armGate(key); // A refusal drops the gate's key reference; a new ALLOW needs explicit rearming.
    const url = await release(pkg, { ...decision, allow: true });
    expect(await (await fetch(url)).text()).toBe('secret');
  } finally { disarmGate(); }
  const bytes = new Uint8Array([0, 1, 2]);
  await expect(unwrapContentKey(toBase64Url(bytes), pair.privateKey)).rejects.toThrow();
});
