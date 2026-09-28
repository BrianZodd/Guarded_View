import type { webcrypto } from 'node:crypto';
import { fromBase64Url, type Jwk } from '@guarded-view/core';

/**
 * The server's copy of Stage 3's `verifyChallenge` (BLUEPRINT.md, Stage 3), with the same signature.
 * The gateway needs it to log a device in (FR-14), and core's `crypto.ts` does not export it yet.
 */

// ECDSA with SHA-256 is the signature scheme the device identity uses (envelope.ts, DeviceIdentity).
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
// P-256 is the curve of every device signing key.
const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
// The nonce is signed as its UTF-8 bytes, exactly as the client signs it.
const utf8 = new TextEncoder();

// nova: a server-side copy of Stage 3's verifyChallenge — when Christopher's crypto.ts exports it from
// '@guarded-view/core', point the import in auth.ts there and delete this file. Nothing else changes.
/**
 * True only when `signature` is a valid ECDSA P-256 signature over `nonce` by the key in `signingJwk`.
 * A malformed key or signature returns false instead of throwing, so a bad login is a refusal (fail closed).
 */
export async function verifyChallenge(nonce: string, signature: string, signingJwk: Jwk): Promise<boolean> {
  try {
    // Turn the stored public JWK back into a key that can only verify.
    const pub = await crypto.subtle.importKey('jwk', signingJwk as webcrypto.JsonWebKey, ECDSA_KEY, false, ['verify']);
    // Check the signature bytes against the nonce bytes with that public key.
    return await crypto.subtle.verify(ECDSA_SIGN, pub, fromBase64Url(signature), utf8.encode(nonce));
  } catch {
    // Bad base64url, a non-P-256 key, or a wrong-length signature all end here.
    return false;
  }
}
