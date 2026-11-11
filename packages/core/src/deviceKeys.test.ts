import { expect, it } from 'vitest';
import { exportPublicJwk, generateDeviceKeys, signChallenge, verifyChallenge } from './crypto.ts';

it('FR-14, NFR-11: device identity exposes public keys only and signs the exact challenge', async () => {
  const keys = await generateDeviceKeys();
  for (const pair of [keys.signing, keys.wrapping]) {
    expect(pair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', pair.privateKey)).rejects.toThrow();
    expect(await exportPublicJwk(pair)).not.toHaveProperty('d');
  }
  const publicKey = await exportPublicJwk(keys.signing);
  const signature = await signChallenge('one-time nonce', keys.signing.privateKey);
  expect(await verifyChallenge('one-time nonce', signature, publicKey)).toBe(true);
  expect(await verifyChallenge('different nonce', signature, publicKey)).toBe(false);
  expect(await verifyChallenge('one-time nonce', 'bad==', publicKey)).toBe(false);
  expect(await verifyChallenge('one-time nonce', signature, { ...publicKey, d: 'private' })).toBe(false);
  await expect(signChallenge('', keys.signing.privateKey)).rejects.toThrow();
  await expect(signChallenge('nonce', keys.wrapping.privateKey)).rejects.toThrow();
  await expect(exportPublicJwk({ ...keys.signing, publicKey: keys.signing.privateKey })).rejects.toThrow();
});
