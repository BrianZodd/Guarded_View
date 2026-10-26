import { canonicalize } from './canonical.ts';
import type { RestrictionSet } from './restrictions.ts';

/**
 * SS1 / Task 9.1: content encryption and decryption helpers (FR-08, FR-09, FR-10, FR-16).
 * Access decisions, recipient key delivery, and the Key Release Gate are separate integration work.
 */
const utf8 = new TextEncoder();
const IV_BYTES = 12;
const TAG_BITS = 128;

/** The binary fields used by ProtectedPackage, encoded as unpadded base64url. */
export interface EncryptedContent {
  iv: string;
  ciphertext: string;
}

/** Encode arbitrary binary content without Node APIs or a large spread argument. */
export function toBase64Url(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Reject malformed or noncanonical encodings before they reach decryption. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) {
    throw new TypeError('Invalid unpadded base64url data.');
  }
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (toBase64Url(bytes) !== value) throw new TypeError('Noncanonical base64url data.');
  return bytes;
}

/** FR-09: preserve the frozen package-id + newline + canonical restrictions binding. */
export function bindingAad(packageId: string, set: RestrictionSet): Uint8Array<ArrayBuffer> {
  if (!packageId.trim() || /[\r\n]/.test(packageId)) {
    throw new TypeError('A nonempty, single-line package ID is required.');
  }
  return utf8.encode(`${packageId}\n${canonicalize(set)}`);
}

/**
 * Generate a fresh, non-extractable key per content package (NFR-11).
 * Recipient key wrapping needs a separate creation/delivery flow; this key cannot be exported.
 */
export function generateContentKey(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

function requireContentKey(key: CryptoKey): void {
  if (key.type !== 'secret' || key.algorithm.name !== 'AES-GCM'
      || !('length' in key.algorithm) || key.algorithm.length !== 256) {
    throw new TypeError('Content encryption requires an AES-256-GCM key.');
  }
}

/** FR-08, FR-10: encrypt locally with a fresh nonce and return only ciphertext and its nonce. */
export async function encryptContent(
  key: CryptoKey,
  plaintext: Uint8Array,
  packageId: string,
  set: RestrictionSet,
): Promise<EncryptedContent> {
  requireContentKey(key);
  const additionalData = bindingAad(packageId, set);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  // Own an ArrayBuffer-backed input; leave the caller's buffer unchanged.
  const input = new Uint8Array(plaintext);
  try {
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData, tagLength: TAG_BITS }, key, input,
    );
    return { iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ciphertext)) };
  } finally {
    input.fill(0);
  }
}

/**
 * FR-09, FR-16: return plaintext in memory only after GCM authentication succeeds.
 * The caller must obtain authorization before calling and clear the returned bytes on conceal.
 * Wrong keys or altered ciphertext, nonce, package ID, or restrictions reject without plaintext.
 */
export async function decryptContent(
  key: CryptoKey,
  iv: string,
  ciphertext: string,
  packageId: string,
  set: RestrictionSet,
): Promise<Uint8Array<ArrayBuffer>> {
  requireContentKey(key);
  const additionalData = bindingAad(packageId, set);
  const nonce = fromBase64Url(iv);
  const encrypted = fromBase64Url(ciphertext);
  if (nonce.length !== IV_BYTES) throw new TypeError('The AES-GCM nonce must be 12 bytes.');
  if (encrypted.length < TAG_BITS / 8) throw new TypeError('The AES-GCM tag is missing or truncated.');
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce, additionalData, tagLength: TAG_BITS }, key, encrypted,
  );
  return new Uint8Array(plaintext);
}
