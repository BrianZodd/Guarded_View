// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { encryptContent, generateContentKey, type AccessDecision } from '@guarded-view/core';
import { armGate, release, conceal, disarmGate } from './keyGate.ts';

const ALLOW: AccessDecision = { at: Date.now(), allow: true, unmet: [], verdicts: [], latencyMs: 0 };
const restrictions = { version: 1 as const, restrictions: [{ type: 'NUM_VIEWERS' as const, max: 1 }] };
async function fixture() {
  const key = await generateContentKey();
  const encrypted = await encryptContent(key, new TextEncoder().encode('protected'), 'p1', restrictions);
  return { key, pkg: { ...encrypted, id: 'p1', contentType: 'text/plain', restrictions } };
}
afterEach(() => { disarmGate(); vi.restoreAllMocks(); });

it('FR-16, FR-21: unarmed, denied and UNKNOWN decisions cannot decrypt', async () => {
  const { key, pkg } = await fixture();
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt');
  await expect(release(pkg, ALLOW)).rejects.toThrow();
  armGate(key);
  await expect(release(pkg, { ...ALLOW, allow: false })).rejects.toThrow();
  await expect(release(pkg, { ...ALLOW, verdicts: [{ type: 'NUM_VIEWERS', status: 'UNKNOWN', reason: 'NO_FACE' }] })).rejects.toThrow();
  expect(decrypt).not.toHaveBeenCalled();
});

it('FR-09, FR-16: ALLOW decrypts original AAD; conceal revokes URL and clears the owned bytes', async () => {
  const { key, pkg } = await fixture();
  const original = crypto.subtle.decrypt.bind(crypto.subtle);
  let buffer: ArrayBuffer | undefined;
  vi.spyOn(crypto.subtle, 'decrypt').mockImplementation(async (...args) => { buffer = await original(...args); return buffer; });
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  armGate(key);
  const url = await release(pkg, ALLOW);
  expect(await (await fetch(url)).text()).toBe('protected');
  conceal();
  expect(revoke).toHaveBeenCalledWith(url);
  expect([...new Uint8Array(buffer!)]).toEqual(Array(9).fill(0));
  await expect(release({ ...pkg, id: 'tampered' }, ALLOW)).rejects.toThrow();
});

it.each(['conceal', 'disarm', 'rearm'] as const)('FR-24, NFR-11: %s cancels in-flight decryption and wipes late plaintext', async action => {
  const { key, pkg } = await fixture();
  let finish!: (value: ArrayBuffer) => void;
  vi.spyOn(crypto.subtle, 'decrypt').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const create = vi.spyOn(URL, 'createObjectURL');
  armGate(key);
  const pending = release(pkg, ALLOW);
  if (action === 'conceal') conceal();
  else if (action === 'disarm') disarmGate();
  else armGate(key);
  const bytes = new Uint8Array([1, 2, 3]);
  finish(bytes.buffer);
  await expect(pending).rejects.toThrow('cancelled');
  expect([...bytes]).toEqual([0, 0, 0]);
  expect(create).not.toHaveBeenCalled();
});

it('NFR-11: extractable keys are rejected and disarm prevents reuse', async () => {
  const { key, pkg } = await fixture();
  const extractable = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['decrypt']);
  expect(() => armGate(extractable)).toThrow();
  armGate(key); disarmGate();
  await expect(release(pkg, ALLOW)).rejects.toThrow();
});

it('FR-21, NFR-11: DENY and malformed decisions drop the key and require explicit rearming', async () => {
  const { key, pkg } = await fixture();
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt');
  for (const decision of [{ ...ALLOW, allow: false }, { ...ALLOW, verdicts: null } as unknown as AccessDecision]) {
    armGate(key);
    await expect(release(pkg, decision)).rejects.toThrow('gate denied');
    await expect(release(pkg, ALLOW)).rejects.toThrow('gate denied');
  }
  expect(decrypt).not.toHaveBeenCalled();
  armGate(key);
  expect(await release(pkg, ALLOW)).toMatch(/^blob:/);
});
