import type { RestrictionSet } from '@guarded-view/core';

/**
 * SS3's port onto SS1's Key Release Gate. The real gate is `../ss1/keyGate.ts` (Stage 3,
 * Christopher) and is not written yet; the four signatures below are its blueprint contract
 * verbatim, so the compiler rejects an implementation that does not match. Until one is installed
 * the default refuses to release: no gate, no plaintext, no display (invariant 2, FR-21).
 *
 * The gate is a module singleton because the key and the decrypted buffer are: one armed key and
 * one plaintext per device at a time, never in React state (FR-16, NFR-11).
 */

/** The fields `release` reads. `PackageView` satisfies it structurally. */
export interface ReleasablePackage {
  id: string;
  iv: string;
  ciphertext: string;
  contentType: string;
  restrictions: RestrictionSet;
}

export interface KeyGate {
  armGate(key: CryptoKey): void;
  release(pkg: ReleasablePackage): Promise<string>;
  conceal(): void;
  disarmGate(): void;
}

// nova: stand-in for ss1/keyGate.ts — when Stage 3 lands, make the default
// `import * as ss1 from '../ss1/keyGate.ts'` (DECISIONS.md 2026-09-20). Nothing else changes.
const NO_GATE: KeyGate = {
  armGate() {},
  release() {
    return Promise.reject(new Error('no key gate installed'));
  },
  conceal() {},
  disarmGate() {},
};

let gate: KeyGate = NO_GATE;

export function installKeyGate(impl: KeyGate): void {
  gate = impl;
}

export function resetKeyGate(): void {
  gate = NO_GATE;
}

export function armGate(key: CryptoKey): void {
  gate.armGate(key);
}

export function release(pkg: ReleasablePackage): Promise<string> {
  return gate.release(pkg);
}

export function conceal(): void {
  gate.conceal();
}

export function disarmGate(): void {
  gate.disarmGate();
}
