import { fromBase64Url } from '@guarded-view/core';

/** FR-15, NFR-11: the device keystore supplies the private key; usable content keys stay local. */
export function unwrapContentKey(wrapped: string, privateKey: CryptoKey): Promise<CryptoKey> {
  if (privateKey.type !== 'private' || privateKey.extractable || privateKey.algorithm.name !== 'RSA-OAEP'
      || !('hash' in privateKey.algorithm)
      || (privateKey.algorithm.hash as KeyAlgorithm).name !== 'SHA-256'
      || !('modulusLength' in privateKey.algorithm) || Number(privateKey.algorithm.modulusLength) < 2048
      || !privateKey.usages.includes('unwrapKey')) {
    throw new TypeError('non-extractable RSA-OAEP SHA-256 unwrapping key of at least 2048 bits required');
  }
  return crypto.subtle.unwrapKey(
    'raw', fromBase64Url(wrapped), privateKey, { name: 'RSA-OAEP' },
    { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
}
