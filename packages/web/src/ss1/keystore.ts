import { generateDeviceKeys, type DeviceKeys } from '@guarded-view/core';
export type { DeviceKeys } from '@guarded-view/core';

const DB = 'guarded-view-keys';
const STORE = 'device';
const RECORD = 'identity';
interface StoredIdentity { keys: DeviceKeys; accountId?: string }

/** Match the existing account service; never silently rename a server identity. */
export function requireAccountId(id: string): void {
  if (!/^[a-z0-9][a-z0-9._@-]{0,63}$/.test(id)) throw new TypeError('invalid account name');
}

function validate(value: StoredIdentity): StoredIdentity {
  const keys = value?.keys;
  for (const [pair, name, privateUsage, publicUsage] of [
    [keys?.signing, 'ECDSA', 'sign', 'verify'],
    [keys?.wrapping, 'RSA-OAEP', 'unwrapKey', 'wrapKey'],
  ] as const) {
    if (!pair || !(pair.privateKey instanceof CryptoKey) || !(pair.publicKey instanceof CryptoKey)
        || pair.privateKey.type !== 'private' || pair.privateKey.extractable
        || pair.publicKey.type !== 'public' || !pair.publicKey.extractable
        || !pair.privateKey.usages.includes(privateUsage) || !pair.publicKey.usages.includes(publicUsage)) {
      throw new Error('invalid stored device keys; do not replace an existing identity');
    }
    for (const key of [pair.privateKey, pair.publicKey]) {
      const algorithm = key.algorithm as EcKeyAlgorithm & RsaHashedKeyAlgorithm;
      if (algorithm.name !== name || (name === 'ECDSA' ? algorithm.namedCurve !== 'P-256'
        : algorithm.hash?.name !== 'SHA-256' || algorithm.modulusLength < 2048)) {
        throw new Error('invalid stored device key algorithm');
      }
    }
  }
  if (value.accountId !== undefined) requireAccountId(value.accountId);
  return value;
}

export interface DeviceKeyStore {
  getOrCreateDeviceKeys(): Promise<DeviceKeys>;
  getAccountId(): Promise<string | undefined>;
  setAccountId(id: string): Promise<void>;
}

/**
 * NFR-11: IndexedDB structured-clones non-extractable device keys, never plaintext or content keys.
 * No memory fallback: failed persistence must not silently register an identity lost on reload.
 * nova: browser storage is not a hardware keystore; clearing site data loses this device identity.
 */
export function createDeviceKeyStore(factory: IDBFactory, name = DB): DeviceKeyStore {
  function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onblocked = () => { blocked = true; reject(new Error('device storage is blocked; close other tabs')); };
      request.onsuccess = () => {
        if (blocked) { request.result.close(); return; }
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    });
  }

  async function transaction<T>(mode: IDBTransactionMode,
    operation: (store: IDBObjectStore, value: StoredIdentity | undefined) => T): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result: T;
        let failure: unknown;
        const request = store.get(RECORD);
        request.onsuccess = () => {
          try {
            const value = request.result === undefined ? undefined : validate(request.result as StoredIdentity);
            result = operation(store, value);
          } catch (error) { failure = error; tx.abort(); }
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure ?? tx.error ?? new Error('device storage transaction aborted'));
        tx.onerror = () => { failure ??= tx.error; };
      });
    } finally { db.close(); }
  }

  return {
    async getOrCreateDeviceKeys() {
      const existing = await transaction('readonly', (_store, value) => value?.keys);
      if (existing) return existing;
      // Crypto awaits happen before the write transaction. Its read/check/write is atomic across tabs.
      const fresh = await generateDeviceKeys();
      return transaction('readwrite', (store, value) => {
        if (value) return value.keys;
        store.add({ keys: fresh } satisfies StoredIdentity, RECORD);
        return fresh;
      });
    },
    getAccountId: () => transaction('readonly', (_store, value) => value?.accountId),
    async setAccountId(id) {
      requireAccountId(id);
      await transaction('readwrite', (store, value) => {
        if (!value) throw new Error('create and persist device keys before saving an account');
        if (value.accountId !== undefined && value.accountId !== id) throw new Error('device already belongs to another account');
        store.put({ keys: value.keys, accountId: id } satisfies StoredIdentity, RECORD);
      });
    },
  };
}

function browserStore(): DeviceKeyStore {
  if (!globalThis.isSecureContext || !globalThis.indexedDB) throw new Error('device keys require secure browser storage');
  return createDeviceKeyStore(globalThis.indexedDB);
}

export async function getOrCreateDeviceKeys(): Promise<DeviceKeys> { return browserStore().getOrCreateDeviceKeys(); }
export async function getAccountId(): Promise<string | undefined> { return browserStore().getAccountId(); }
export async function setAccountId(id: string): Promise<void> { return browserStore().setAccountId(id); }
