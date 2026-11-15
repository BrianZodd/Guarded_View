import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { generateDeviceKeys, type DeviceKeys } from '@guarded-view/core';
import { createFakeApi } from '../api.fake.ts';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { createDeviceIdentity } from '../ss1/deviceIdentity.ts';
import type { DeviceKeyStore } from '../ss1/keystore.ts';
import { SignIn } from './SignIn.tsx';

/*
 * Registration and sign-in (FR-13, FR-14) with SS1's real device identity over an in-memory key
 * store: controls lock while a request runs, errors are said in words, and nothing falls back to
 * another identity.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let signedIn: string[];

beforeEach(() => {
  signedIn = [];
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function memoryStore(): DeviceKeyStore & { keys?: DeviceKeys } {
  let id: string | undefined;
  const store: DeviceKeyStore & { keys?: DeviceKeys } = {
    async getOrCreateDeviceKeys() { return (store.keys ??= await generateDeviceKeys()); },
    async getAccountId() { return id; },
    async setAccountId(next) { id = next; },
  };
  return store;
}

async function render(api: ApiClient, device = createDeviceIdentity(memoryStore())): Promise<void> {
  await act(async () => {
    root.render(createElement(SignIn, { api, device, onSignedIn: (id: string) => { signedIn.push(id); } }));
  });
}
async function type(value: string): Promise<void> {
  const input = container.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
async function click(label: string): Promise<void> {
  await act(async () => { button(label).click(); });
}
/** Key generation and the sign-in run asynchronously; wait until `check` holds. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  if (!check()) throw new Error(`timed out; screen shows: ${container.textContent}`);
}
const text = () => container.textContent ?? '';

describe('sign-in and registration (FR-13, FR-14)', () => {
  it('both buttons stay off until a name is typed; creating an account registers then signs in', async () => {
    const api = createFakeApi('amaurys');
    const calls: string[] = [];
    const spy: ApiClient = { ...api, register: async (i) => { calls.push(`register:${i.id}`); }, login: async (id) => { calls.push(`login:${id}`); } };
    await render(spy);
    expect(button('Create account').disabled).toBe(true);
    await type('amaurys');
    await click('Create account');
    await until(() => signedIn.length > 0);
    expect(calls).toEqual(['register:amaurys', 'login:amaurys']);
    expect(signedIn).toEqual(['amaurys']);
  });

  it('controls are disabled while a request is in flight', async () => {
    const api = createFakeApi('amaurys');
    let release: (() => void) | undefined;
    const slow: ApiClient = { ...api, login: () => new Promise<void>((resolve) => { release = resolve; }) };
    await render(slow);
    await type('amaurys');
    await click('Sign in');
    await until(() => release !== undefined);
    expect(button('Sign in').disabled).toBe(true);
    expect(button('Create account').disabled).toBe(true);
    expect(container.querySelector('input')!.disabled).toBe(true);
    await act(async () => { release!(); });
    expect(signedIn).toEqual(['amaurys']);
  });

  it('a taken name says so, and nothing signs in', async () => {
    const api = createFakeApi('amaurys');
    const taken: ApiClient = { ...api, register: async () => { throw new ApiError(409, 'That name is taken; on a new device pick a new name.'); } };
    await render(taken);
    await type('brian');
    await click('Create account');
    await until(() => text().includes('That name is taken'));
    expect(signedIn).toEqual([]);
    expect(button('Sign in').disabled).toBe(false);
  });

  it('registration that succeeded but whose sign-in failed retries sign-in with the same keys, not a new registration', async () => {
    const api = createFakeApi('amaurys');
    const store = memoryStore();
    let registered = 0;
    let logins = 0;
    const flaky: ApiClient = {
      ...api,
      register: async () => { registered += 1; },
      login: async () => { logins += 1; if (logins === 1) throw new ApiError(401, 'Signing in failed: this device’s key was not accepted for that name.'); },
    };
    await render(flaky, createDeviceIdentity(store));
    await type('brian');
    await click('Create account');
    await until(() => signedIn.length > 0);
    const keysAfter = await store.getOrCreateDeviceKeys();
    expect([registered, logins]).toEqual([1, 2]);
    expect(store.keys).toBe(keysAfter);
    expect(signedIn).toEqual(['brian']);
  });

  it('FR-14: after a registration that succeeded, a failed sign-in (network) leaves only Sign in, with the same name and keys', async () => {
    const api = createFakeApi('amaurys');
    const store = memoryStore();
    let registered = 0;
    let logins = 0;
    const flaky: ApiClient = {
      ...api,
      register: async () => { registered += 1; },
      login: async () => { logins += 1; if (logins === 1) throw new ApiError(0, 'No answer from the server. Check the connection and try again.'); },
    };
    await render(flaky, createDeviceIdentity(store));
    await type('brian');
    await click('Create account');
    await until(() => text().includes('No answer from the server'));
    expect(signedIn).toEqual([]);
    // The account exists: its name is fixed, creating another one is off, and the screen says what to press.
    expect(text()).toContain('“brian” was created on this device');
    expect(button('Create account').disabled).toBe(true);
    expect(container.querySelector('input')!.disabled).toBe(true);
    const keys = await store.getOrCreateDeviceKeys();
    await click('Sign in');
    await until(() => signedIn.length > 0);
    expect([registered, logins]).toEqual([1, 2]);
    expect(store.keys).toBe(keys);
    expect(signedIn).toEqual(['brian']);
  });

  it('FR-14: the pending account survives a reload of the screen, and Create account cannot register a second name', async () => {
    const api = createFakeApi('amaurys');
    let registered = 0;
    const down: ApiClient = {
      ...api,
      register: async () => { registered += 1; },
      login: async () => { throw new ApiError(0, 'No answer from the server. Check the connection and try again.'); },
    };
    const device = createDeviceIdentity(memoryStore());
    await render(down, device);
    await type('brian');
    await click('Create account');
    await until(() => text().includes('No answer from the server'));
    act(() => root.unmount());
    root = createRoot(container);
    await render(down, device);
    expect(text()).toContain('“brian” was created on this device');
    expect(button('Create account').disabled).toBe(true);
    expect(registered).toBe(1);
  });

  it('a name that is taken, with no account made on this device, points at Sign in in case it was made here', async () => {
    const api = createFakeApi('amaurys');
    const taken: ApiClient = { ...api, register: async () => { throw new ApiError(409, 'That name is taken; on a new device pick a new name.'); } };
    await render(taken);
    await type('brian');
    await click('Create account');
    await until(() => text().includes('That name is taken'));
    expect(text()).toContain('If you made it on this device, press Sign in');
  });

  it('a different name on a device that already has an account is refused in words, never switched', async () => {
    const api = createFakeApi('amaurys');
    const store = memoryStore();
    await store.setAccountId('amaurys');
    await render(api, createDeviceIdentity(store));
    await type('brian');
    await click('Sign in');
    await until(() => text().includes('already holds'));
    expect(container.textContent).toContain('already holds the keys of a different account');
    expect(signedIn).toEqual([]);
  });

  it('a storage failure is reported, not hidden', async () => {
    const api = createFakeApi('amaurys');
    const broken: DeviceKeyStore = {
      getOrCreateDeviceKeys: async () => { throw new Error('storage is blocked'); },
      getAccountId: async () => undefined,
      setAccountId: async () => {},
    };
    await render(api, createDeviceIdentity(broken));
    await type('brian');
    await click('Create account');
    await until(() => text().includes('key storage did not work'));
    expect(container.textContent).toContain('key storage did not work');
    expect(signedIn).toEqual([]);
  });
});
