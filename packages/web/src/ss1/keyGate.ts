import { decryptContent, type AccessDecision } from '@guarded-view/core';
import type { ReleasablePackage } from '../ss3/keyGate.ts';

// One viewing session owns the gate. CryptoKeys stay non-extractable and outside React state.
let key: CryptoKey | null = null;
let plaintext: Uint8Array<ArrayBuffer> | null = null;
let url: string | null = null;
let epoch = 0;

export function conceal(): void {
  epoch += 1;
  if (url) URL.revokeObjectURL(url);
  url = null;
  plaintext?.fill(0);
  plaintext = null;
}

export function disarmGate(): void { conceal(); key = null; }

export function armGate(value: CryptoKey): void {
  disarmGate();
  if (value.type !== 'secret' || value.extractable || value.algorithm.name !== 'AES-GCM'
      || !('length' in value.algorithm) || value.algorithm.length !== 256 || !value.usages.includes('decrypt')) {
    throw new TypeError('gate requires a non-extractable AES-256-GCM decryption key');
  }
  key = value;
}

/** FR-16, FR-21: SS3 supplies its current decision; uncertainty never starts decryption. */
export async function release(pkg: ReleasablePackage, decision: AccessDecision): Promise<string> {
  conceal();
  if (!key || decision?.allow !== true || !Array.isArray(decision.unmet) || decision.unmet.length !== 0
      || !Array.isArray(decision.verdicts) || decision.verdicts.some(v => v?.status !== 'SATISFIED')) {
    disarmGate();
    throw new Error('gate denied');
  }
  const mine = epoch;
  const bytes = await decryptContent(key, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
  if (mine !== epoch) { bytes.fill(0); throw new Error('release cancelled'); }
  try {
    url = URL.createObjectURL(new Blob([bytes], { type: pkg.contentType }));
    plaintext = bytes;
    return url;
  } catch (error) { bytes.fill(0); throw error; }
}

// nova: JS cannot wipe CryptoKey or Blob backing memory — overwrite owned bytes, revoke URLs,
// and drop key references; a future platform keystore must provide stronger destruction guarantees.
