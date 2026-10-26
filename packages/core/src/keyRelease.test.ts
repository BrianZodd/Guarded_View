import { describe, expect, it, vi } from 'vitest';
import { createKeyReleaseGate } from './keyRelease.ts';
import { assessmentWithFaces } from './fakes.ts';
import { parseRestrictionSet } from './restrictions.ts';

const set = parseRestrictionSet({ version: 1, restrictions: [{ type: 'ALLOW_PEOPLE', people: ['fergie'] }] });
const context = { viewerId: 'fergie', viewerTally: { total: 0, lastCount: 0 }, online: true, faceScoreThreshold: 0.5, objectScoreThreshold: 0.5 };
const makeKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

describe('M9 key released only under ALLOW (FR-20, FR-21, FR-23)', () => {
  it('releases a real non-extractable key only after an allowing assessment', async () => {
    const provider = vi.fn(makeKey);
    const gate = createKeyReleaseGate(provider);
    const result = await gate.assessAndRelease(set, assessmentWithFaces(1), context);
    expect(result.decision.allow).toBe(true);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(result.key?.extractable).toBe(false);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = new TextEncoder().encode('M9 test content');
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, result.key!, bytes);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, result.key!, encrypted);
    expect(new Uint8Array(decrypted)).toEqual(bytes);
  });

  it.each(['UNSATISFIED', 'UNKNOWN'] as const)('never calls SS1 for %s', async (status) => {
    const provider = vi.fn(makeKey);
    const gate = createKeyReleaseGate(provider);
    const a = assessmentWithFaces(1);
    if (status === 'UNKNOWN') a.camera.status = 'denied';
    const result = await gate.assessAndRelease(set, a, { ...context, viewerId: status === 'UNKNOWN' ? 'fergie' : 'mallory' });
    expect(result.decision.verdicts[0]?.status).toBe(status);
    expect(result.key).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it('withholds a key when another restriction fails despite an allowed identity', async () => {
    const provider = vi.fn(makeKey);
    const gate = createKeyReleaseGate(provider);
    const combined = parseRestrictionSet({ version: 1, restrictions: [
      ...set.restrictions, { type: 'NO_EXT_DISPLAY' },
    ] });
    const result = await gate.assessAndRelease(combined, assessmentWithFaces(1), context);
    expect(result.decision.unmet).toEqual(['NO_EXT_DISPLAY']);
    expect(result.key).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(['conceal', 'refusal'] as const)('discards a late key after %s', async (action) => {
    const key = await makeKey();
    let resolve!: (key: CryptoKey) => void;
    const provider = vi.fn(() => new Promise<CryptoKey>((done) => { resolve = done; }));
    const gate = createKeyReleaseGate(provider);
    const pending = gate.assessAndRelease(set, assessmentWithFaces(1), context);
    if (action === 'conceal') gate.conceal();
    else await gate.assessAndRelease(set, assessmentWithFaces(0), context);
    resolve(key);
    expect((await pending).key).toBeNull();
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid restriction sets before obtaining a key', async () => {
    const provider = vi.fn(makeKey);
    const gate = createKeyReleaseGate(provider);
    await expect(gate.assessAndRelease({ version: 1, restrictions: [] }, assessmentWithFaces(1), context)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
  });

  it('propagates SS1 failure without releasing a key', async () => {
    const gate = createKeyReleaseGate(async () => { throw new Error('broker refused'); });
    await expect(gate.assessAndRelease(set, assessmentWithFaces(1), context)).rejects.toThrow('broker refused');
  });

  it('rejects an extractable provider key', async () => {
    const gate = createKeyReleaseGate(() => crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 }, true, ['decrypt'],
    ));
    await expect(gate.assessAndRelease(set, assessmentWithFaces(1), context)).rejects.toThrow('non-extractable');
  });
});
