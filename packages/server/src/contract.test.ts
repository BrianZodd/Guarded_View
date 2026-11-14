import { test, type TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';
import { toBase64Url } from '@guarded-view/core';
import { CONTRACT_ACCOUNTS, contractCases } from '../../web/src/api.contract.ts';
import { createApiClient } from '../../web/src/api.http.ts';
import type { ApiClient } from '../../web/src/api.ts';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';

/**
 * The shared ApiClient contract (packages/web/src/api.contract.ts) against the real client and a real
 * gateway over HTTP and WebSocket: the same cases the in-memory fake passes in api.contract.test.ts.
 */

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RSA_KEY = { name: 'RSA-OAEP', hash: 'SHA-256', publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 } as const;

// RSA generation is slow, so every account shares one signing pair and one wrapping pair; the server
// does not require distinct keys.
const sharedKeys = (async () => {
  const signing = await crypto.subtle.generateKey(ECDSA_KEY, false, ['sign', 'verify']);
  const wrapping = await crypto.subtle.generateKey(RSA_KEY, true, ['wrapKey', 'unwrapKey']);
  return {
    signing,
    signingKey: await crypto.subtle.exportKey('jwk', signing.publicKey) as { kty: string },
    wrappingKey: await crypto.subtle.exportKey('jwk', wrapping.publicKey) as { kty: string },
  };
})();

/** A gateway on a free loopback port with every contract account registered and logged in. */
async function start(t: TestContext): Promise<(id: string) => Promise<ApiClient>> {
  const gateway = createGateway(openDatabase(':memory:'));
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  const keys = await sharedKeys;
  const clients = new Map<string, ApiClient>();
  for (const id of CONTRACT_ACCOUNTS) {
    const api = createApiClient(`http://127.0.0.1:${port}`);
    await api.register({ id, signingKey: keys.signingKey, wrappingKey: keys.wrappingKey });
    await api.login(id, async (nonce) => toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA_SIGN, keys.signing.privateKey, new TextEncoder().encode(nonce)))));
    clients.set(id, api);
  }
  return async (id) => {
    const api = clients.get(id);
    if (!api) throw new Error(`no such contract account: ${id}`);
    return api;
  };
}

for (const { name, run } of contractCases) {
  test(`contract, real client: ${name}`, { timeout: 20_000 }, async (t) => {
    await run({ client: await start(t) });
  });
}
