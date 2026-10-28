import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessDecision, RestrictionSet } from '@guarded-view/core';
import { createLocalKeyGate, sealLocalPackage, type SealedLocalPackage } from './localKeyGate.ts';

/*
 * The single-device demo gate (WBS 13.1). It stands where SS1's gate and the server's key broker
 * will stand, so these tests prove only what it does itself; the ordering around it is proved in
 * `useViewerSession.test.ts`.
 */

const ONE_VIEWER: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const ALLOW: AccessDecision = { at: 0, allow: true, unmet: [], verdicts: [], latencyMs: 0 };
const SAMPLE = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

let blobParts: Uint8Array[] = [];
let created: string[] = [];
let revoked: string[] = [];

beforeEach(() => {
  blobParts = [];
  created = [];
  revoked = [];
  const RealBlob = Blob;
  vi.stubGlobal('Blob', class extends RealBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      for (const p of parts ?? []) if (p instanceof Uint8Array) blobParts.push(p);
      super(parts, options);
    }
  });
  // jsdom has no object URLs; record what the gate creates and revokes.
  let n = 0;
  URL.createObjectURL = vi.fn(() => {
    n += 1;
    const url = `blob:local/${n}`;
    created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revoked.push(url);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function sealed(): Promise<SealedLocalPackage> {
  return sealLocalPackage(new Uint8Array(SAMPLE), 'image/svg+xml', ONE_VIEWER, 'pkg-local');
}

describe('localKeyGate', () => {
  it('FR-20, claim 1 step 5: refuses to release before an allowing decision arms it', async () => {
    const { pkg } = await sealed();
    const gate = createLocalKeyGate();
    await expect(gate.release(pkg, ALLOW)).rejects.toThrow('gate not armed');
    expect(created).toEqual([]);
  });

  it('FR-21: an armed gate still refuses a disallowing decision and decrypts nothing', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const deny: AccessDecision = { ...ALLOW, allow: false, unmet: ['NUM_VIEWERS'] };
    await expect(gate.release(pkg, deny)).rejects.toThrow('gate denied');
    expect(created).toEqual([]);
  });

  it('FR-16: after arming, release decrypts exactly the sealed bytes into an object URL', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const url = await gate.release(pkg, ALLOW);
    expect(url).toBe('blob:local/1');
    expect(blobParts).toHaveLength(1);
    expect(Array.from(blobParts[0] ?? [])).toEqual(Array.from(SAMPLE));
  });

  it('FR-09: a changed restriction set (wrong AAD) fails to decrypt and creates no object URL', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const swapped = { ...pkg, restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] } as RestrictionSet };
    await expect(gate.release(swapped, ALLOW)).rejects.toThrow();
    expect(created).toEqual([]);
  });

  it('FR-16, NFR-11: conceal revokes the object URL and zeroes the plaintext buffer', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const url = await gate.release(pkg, ALLOW);
    gate.conceal();
    expect(revoked).toEqual([url]);
    expect((blobParts[0] ?? new Uint8Array([1])).every((b) => b === 0)).toBe(true);
  });

  it('FR-16: a second release conceals the first before decrypting again', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const first = await gate.release(pkg, ALLOW);
    await gate.release(pkg, ALLOW);
    expect(revoked).toEqual([first]);
  });

  it('disarm drops the key: release after disarm refuses', async () => {
    const { pkg, key } = await sealed();
    const gate = createLocalKeyGate();
    gate.armGate(key);
    const url = await gate.release(pkg, ALLOW);
    gate.disarmGate();
    expect(revoked).toEqual([url]);
    await expect(gate.release(pkg, ALLOW)).rejects.toThrow('gate not armed');
  });

  it('FR-10, NFR-11: sealing zeroes the caller plaintext and the package carries only ciphertext', async () => {
    const plain = new Uint8Array(SAMPLE);
    const { pkg } = await sealLocalPackage(plain, 'image/svg+xml', ONE_VIEWER, 'pkg-local');
    expect(plain.every((b) => b === 0)).toBe(true);
    expect(pkg.ciphertext).not.toContain('svg');
    expect(pkg.contentType).toBe('image/svg+xml');
    expect(pkg.restrictions).toEqual(ONE_VIEWER);
  });

  it('FR-11: sealing rejects a restriction set the real model rejects', async () => {
    const bad = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 0 }] } as RestrictionSet;
    await expect(sealLocalPackage(new Uint8Array(SAMPLE), 'image/svg+xml', bad, 'pkg-local')).rejects.toThrow();
  });
});
