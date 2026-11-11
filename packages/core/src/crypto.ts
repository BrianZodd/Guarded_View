import { canonicalize } from './canonical.ts';
import type { RestrictionSet } from './restrictions.ts';
import type { Jwk } from './envelope.ts';

/**
 * SS1 / Task 9.1: content encryption and decryption helpers (FR-08, FR-09, FR-10, FR-16).
 * Access decisions, recipient key delivery, and the Key Release Gate are separate integration work.
 */
const utf8 = new TextEncoder();
const IV_BYTES = 12;
const TAG_BITS = 128;

export interface DeviceKeyPair { publicKey: CryptoKey; privateKey: CryptoKey }
export interface DeviceKeys { signing: DeviceKeyPair; wrapping: DeviceKeyPair }

/** FR-14, NFR-11: persist these device keys, never a content key. Private halves cannot be exported. */
export async function generateDeviceKeys(): Promise<DeviceKeys> {
  const [signing, wrapping] = await Promise.all([
    crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']),
    crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, false, ['wrapKey', 'unwrapKey']),
  ]);
  return { signing, wrapping };
}

/** Export only the public half for registration; private JWKs never cross the wire. */
export async function exportPublicJwk(pair: DeviceKeyPair): Promise<Jwk> {
  if (pair.publicKey.type !== 'public') throw new TypeError('public key required');
  return await crypto.subtle.exportKey('jwk', pair.publicKey) as Jwk;
}

/** FR-14: sign the server's UTF-8 nonce, matching the existing gateway protocol. */
export async function signChallenge(nonce: string, privateKey: CryptoKey): Promise<string> {
  if (privateKey.type !== 'private' || privateKey.extractable || privateKey.algorithm.name !== 'ECDSA'
      || !('namedCurve' in privateKey.algorithm) || privateKey.algorithm.namedCurve !== 'P-256'
      || !privateKey.usages.includes('sign')) throw new TypeError('non-extractable P-256 signing key required');
  if (typeof nonce !== 'string' || !nonce.length || nonce.length > 1024) throw new TypeError('invalid challenge');
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, utf8.encode(nonce));
  return toBase64Url(new Uint8Array(signature));
}

/** FR-14: malformed public keys and signatures fail closed, as the gateway does. */
export async function verifyChallenge(nonce: string, signature: string, signingJwk: Jwk): Promise<boolean> {
  try {
    if ('d' in signingJwk) return false;
    const key = await crypto.subtle.importKey('jwk', signingJwk,
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key,
      fromBase64Url(signature), utf8.encode(nonce));
  } catch { return false; }
}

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
