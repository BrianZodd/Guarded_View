import * as ss1 from '../ss1/keyGate.ts';
import type { AccessDecision, RestrictionSet } from '@guarded-view/core';

/**
 * SS3's port onto SS1's Key Release Gate. The default is `../ss1/keyGate.ts`.
 * Release requires the current allowing decision as well as the original encrypted package.
 * Tests may install an implementation of this same contract (invariant 2, FR-21).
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
  release(pkg: ReleasablePackage, decision: AccessDecision): Promise<string>;
  conceal(): void;
  disarmGate(): void;
}

let gate: KeyGate = ss1;

export function installKeyGate(impl: KeyGate): void {
  gate.disarmGate();
  gate = impl;
}

export function resetKeyGate(): void {
  gate.disarmGate();
  gate = ss1;
}

export function armGate(key: CryptoKey): void {
  gate.armGate(key);
}

export function release(pkg: ReleasablePackage, decision: AccessDecision): Promise<string> {
  return gate.release(pkg, decision);
}

export function conceal(): void {
  gate.conceal();
}

export function disarmGate(): void {
  gate.disarmGate();
}
