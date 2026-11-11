// @vitest-environment node
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { exportPublicJwk, signChallenge, verifyChallenge } from '@guarded-view/core';
import { createDeviceKeyStore, getOrCreateDeviceKeys } from './keystore.ts';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('FR-14, NFR-11: concurrent tabs and reloads retain the same non-extractable identity', async () => {
  const factory = new IDBFactory();
  const a = createDeviceKeyStore(factory);
  const b = createDeviceKeyStore(factory);
  const [first, second] = await Promise.all([a.getOrCreateDeviceKeys(), b.getOrCreateDeviceKeys()]);
  expect(await exportPublicJwk(first.signing)).toEqual(await exportPublicJwk(second.signing));
  expect(await exportPublicJwk(first.wrapping)).toEqual(await exportPublicJwk(second.wrapping));
  await a.setAccountId('christopher');
  const reloaded = createDeviceKeyStore(factory);
  expect(await reloaded.getAccountId()).toBe('christopher');
  const loaded = await reloaded.getOrCreateDeviceKeys();
  const signature = await signChallenge('reload', loaded.signing.privateKey);
  expect(await verifyChallenge('reload', signature, await exportPublicJwk(first.signing))).toBe(true);
  for (const pair of [loaded.signing, loaded.wrapping]) {
    expect(pair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', pair.privateKey)).rejects.toThrow();
  }
  await expect(reloaded.setAccountId('someone-else')).rejects.toThrow('another account');
  expect(await reloaded.getAccountId()).toBe('christopher');
});

it('FR-14: accounts cannot exist without durable keys and invalid names are rejected', async () => {
  const store = createDeviceKeyStore(new IDBFactory());
  expect(await store.getAccountId()).toBeUndefined();
  await expect(store.setAccountId('chris')).rejects.toThrow('persist');
  await expect(store.setAccountId('Invalid Name')).rejects.toThrow('invalid');
});

it('NFR-11: storage failure rejects instead of returning an ephemeral identity', async () => {
  const store = createDeviceKeyStore(new IDBFactory());
  const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
    throw new DOMException('quota', 'QuotaExceededError');
  });
  await expect(store.getOrCreateDeviceKeys()).rejects.toThrow('quota');
  expect(await store.getAccountId()).toBeUndefined();
  add.mockRestore();
  expect((await store.getOrCreateDeviceKeys()).signing.privateKey.extractable).toBe(false);
});

it('NFR-11: corrupt persisted identity fails closed without generating replacement keys', async () => {
  const factory = new IDBFactory();
  const store = createDeviceKeyStore(factory);
  await store.getOrCreateDeviceKeys();
  await new Promise<void>((resolve, reject) => {
    const request = factory.open('guarded-view-keys', 1);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('device', 'readwrite');
      tx.objectStore('device').put({ accountId: 'chris', keys: {} }, 'identity');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
    request.onerror = () => reject(request.error);
  });
  const generate = vi.spyOn(crypto.subtle, 'generateKey');
  await expect(store.getOrCreateDeviceKeys()).rejects.toThrow('invalid stored');
  expect(generate).not.toHaveBeenCalled();
});

it('NFR-11: browser entry point refuses insecure contexts', async () => {
  vi.stubGlobal('isSecureContext', false);
  await expect(getOrCreateDeviceKeys()).rejects.toThrow('secure browser storage');
});
