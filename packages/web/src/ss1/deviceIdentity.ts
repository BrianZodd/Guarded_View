import { exportPublicJwk, signChallenge, type DeviceIdentity } from '@guarded-view/core';
import { getAccountId, getOrCreateDeviceKeys, setAccountId, requireAccountId, type DeviceKeyStore } from './keystore.ts';
import { unwrapContentKey } from './unwrap.ts';

/** SS4 supplies its authenticated client; SS1 owns keys, signing, and local unwrapping only. */
export interface IdentityApi {
  register(identity: DeviceIdentity): Promise<void>;
  login(id: string, sign: (nonce: string) => Promise<string>): Promise<void>;
}

const browserStore: DeviceKeyStore = { getAccountId, getOrCreateDeviceKeys, setAccountId };

/** No session token or usable content key is persisted by this adapter. */
export function createDeviceIdentity(store: DeviceKeyStore = browserStore) {
  async function publicIdentity(id: string): Promise<DeviceIdentity> {
    requireAccountId(id);
    const keys = await store.getOrCreateDeviceKeys();
    return { id, signingKey: await exportPublicJwk(keys.signing), wrappingKey: await exportPublicJwk(keys.wrapping) };
  }

  async function login(api: IdentityApi, id: string): Promise<void> {
    const keys = await store.getOrCreateDeviceKeys();
    await api.login(id, nonce => signChallenge(nonce, keys.signing.privateKey));
    // Remember only a name for which these persisted keys have proved ownership to the server.
    await store.setAccountId(id);
  }

  return {
    async register(api: IdentityApi, id: string): Promise<void> {
      requireAccountId(id);
      const saved = await store.getAccountId();
      if (saved !== undefined && saved !== id) throw new Error('device already belongs to another account');
      await api.register(await publicIdentity(id));
      await login(api, id);
    },
    async login(api: IdentityApi, id: string): Promise<void> {
      requireAccountId(id);
      const saved = await store.getAccountId();
      if (saved !== undefined && saved !== id) throw new Error('device already belongs to another account');
      await login(api, id);
    },
    async restore(api: IdentityApi): Promise<string | undefined> {
      const id = await store.getAccountId();
      if (id !== undefined) await login(api, id);
      return id;
    },
    async unwrap(wrapped: string): Promise<CryptoKey> {
      if (await store.getAccountId() === undefined) throw new Error('device has no registered account');
      const keys = await store.getOrCreateDeviceKeys();
      return unwrapContentKey(wrapped, keys.wrapping.privateKey);
    },
  };
}
