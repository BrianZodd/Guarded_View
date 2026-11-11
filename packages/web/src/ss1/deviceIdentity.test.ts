// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { toBase64Url, verifyChallenge, type DeviceIdentity } from '@guarded-view/core';
import { createDeviceKeyStore } from './keystore.ts';
import { createDeviceIdentity, type IdentityApi } from './deviceIdentity.ts';

it('FR-14, FR-15: registration, reload login and unwrapping use the persisted device keys', async () => {
  const factory = new IDBFactory();
  const store = createDeviceKeyStore(factory);
  let registered: DeviceIdentity | undefined;
  const api: IdentityApi = {
    register: vi.fn(async identity => { registered = identity; }),
    login: vi.fn(async (id, sign) => {
      expect(id).toBe(registered!.id);
      expect(await verifyChallenge('nonce', await sign('nonce'), registered!.signingKey)).toBe(true);
    }),
  };
  await createDeviceIdentity(store).register(api, 'chris');
  expect(registered!.signingKey).not.toHaveProperty('d');
  expect(registered!.wrappingKey).not.toHaveProperty('d');
  const reloaded = createDeviceIdentity(createDeviceKeyStore(factory));
  expect(await reloaded.restore(api)).toBe('chris');
  const publicKey = await crypto.subtle.importKey('jwk', registered!.wrappingKey as JsonWebKey,
    { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['wrapKey']);
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const wrapped = toBase64Url(new Uint8Array(await crypto.subtle.wrapKey('raw', aes, publicKey, 'RSA-OAEP')));
  const unwrapped = await reloaded.unwrap(wrapped);
  expect(unwrapped.extractable).toBe(false);
  expect(unwrapped.usages).toEqual(['decrypt']);
  await expect(crypto.subtle.exportKey('raw', unwrapped)).rejects.toThrow();
  await expect(reloaded.register(api, 'other')).rejects.toThrow('another account');
  expect(api.register).toHaveBeenCalledTimes(1);
});

it('FR-14: failed registration/sign-in is not remembered; retry login recovers using the same keys', async () => {
  const store = createDeviceKeyStore(new IDBFactory());
  const device = createDeviceIdentity(store);
  const api: IdentityApi = { register: vi.fn(async () => {}), login: vi.fn(async () => { throw new Error('offline'); }) };
  await expect(device.register(api, 'chris')).rejects.toThrow('offline');
  expect(await store.getAccountId()).toBeUndefined();
  const keys = await store.getOrCreateDeviceKeys();
  const login = { ...api, login: vi.fn(async () => {}) };
  await device.login(login, 'chris');
  expect(await store.getAccountId()).toBe('chris');
  expect(await crypto.subtle.exportKey('jwk', (await store.getOrCreateDeviceKeys()).signing.publicKey))
    .toEqual(await crypto.subtle.exportKey('jwk', keys.signing.publicKey));
});

it('FR-14: storage errors stop registration before contacting the server', async () => {
  const store = createDeviceKeyStore(new IDBFactory());
  vi.spyOn(store, 'getOrCreateDeviceKeys').mockRejectedValue(new Error('storage unavailable'));
  const api: IdentityApi = { register: vi.fn(async () => {}), login: vi.fn(async () => {}) };
  await expect(createDeviceIdentity(store).register(api, 'chris')).rejects.toThrow('storage unavailable');
  expect(api.register).not.toHaveBeenCalled();
});
