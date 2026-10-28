import {
  decryptContent, encryptContent, generateContentKey, parseRestrictionSet, restrictionDigest,
  type PackageView, type RestrictionSet,
} from '@guarded-view/core';
import type { KeyGate } from './keyGate.ts';

/**
 * DEMO ONLY (WBS 13.1, `?demo=e2e`). A key gate for one device playing both sender and recipient:
 * it holds the content key in memory and decrypts with core's `decryptContent` when the hook asks.
 * Never installed by default; the default is SS1's real gate, which needs the server's key broker.
 */

// nova: stands in for ss1/keyGate.ts plus the server key broker — retire this file once Stage 3
// and Stage 7 are on main; the two-device round trip (BLUEPRINT Stage 8) replaces the demo.
export function createLocalKeyGate(): KeyGate {
  let contentKey: CryptoKey | null = null;
  let plaintext: Uint8Array | null = null;
  let objectUrl: string | null = null;

  // JavaScript cannot guarantee memory is wiped; zeroing our one buffer is the best available.
  const conceal = (): void => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    plaintext?.fill(0);
    plaintext = null;
  };

  return {
    armGate(key) {
      contentKey = key;
    },
    async release(pkg, decision) {
      if (!contentKey) throw new Error('gate not armed');
      conceal();
      // Same contract as ss1/keyGate.ts: anything short of a clean ALLOW never decrypts (FR-21).
      if (decision?.allow !== true || decision.unmet.length !== 0
          || decision.verdicts.some(v => v.status !== 'SATISFIED')) throw new Error('gate denied');
      const bytes = await decryptContent(contentKey, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
      plaintext = bytes;
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: pkg.contentType }));
      return objectUrl;
    },
    conceal,
    disarmGate() {
      conceal();
      contentKey = null;
    },
  };
}

export interface SealedLocalPackage {
  pkg: PackageView;
  key: CryptoKey;
}

/**
 * The sender half on the same device: validate the set with the real model, encrypt with the set as
 * AAD (FR-09, FR-10), and zero the caller's plaintext so only ciphertext survives.
 */
export async function sealLocalPackage(
  plaintext: Uint8Array, contentType: string, set: RestrictionSet, id: string,
): Promise<SealedLocalPackage> {
  try {
    const restrictions = parseRestrictionSet(set);
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plaintext, id, restrictions);
    const pkg: PackageView = {
      id, senderId: 'this-device', createdAt: Date.now(), contentType, title: 'Sample protected photo',
      restrictions, restrictionDigest: await restrictionDigest(restrictions), iv, ciphertext,
      revoked: false, viewerTotal: 0,
    };
    return { pkg, key };
  } finally {
    plaintext.fill(0);
  }
}
