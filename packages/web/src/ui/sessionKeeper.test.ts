import { describe, expect, it } from 'vitest';
import type { PushMessage } from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { createSessionKeeper } from './sessionKeeper.ts';

/* NFR-14, NFR-22: an expired login is renewed once with the device keys, and the failed call retried once. */

const signedOut = () => new ApiError(401, 'You are signed out. Sign in again, then try once more.');

/** A client whose token is good only after `login`; `expire()` ends it, as the server's clock would. */
function scripted() {
  const state = { good: true, logins: 0, calls: 0, lost: () => {} };
  const sockets: Array<{ onStatus?: (up: boolean) => void; closed: boolean }> = [];
  const client = {
    register: async () => {},
    login: async () => { state.logins += 1; state.good = true; },
    inbox: async () => {
      state.calls += 1;
      if (!state.good) { state.lost(); throw signedOut(); }
      return [];
    },
    audit: async () => [],
    connect(_m: (m: PushMessage) => void, onStatus?: (up: boolean) => void) {
      const socket: { onStatus?: (up: boolean) => void; closed: boolean } = { closed: false };
      if (onStatus) socket.onStatus = onStatus;
      sockets.push(socket);
      return () => { socket.closed = true; };
    },
  } as unknown as ApiClient;
  return { state, sockets, make: (onLost: () => void) => { state.lost = onLost; return client; } };
}

const explain = (err: unknown) => (err instanceof Error ? err.message : 'unknown');

describe('session keeper', () => {
  it('a 401 signs in again once, even for concurrent calls, then retries each call once', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    keeper.arm(async () => { await Promise.resolve(); await keeper.client.login('amaurys', async () => ''); }, () => {});
    s.state.good = false;
    const results = await Promise.all([keeper.client.inbox(), keeper.client.inbox(), keeper.client.inbox()]);
    expect(results).toEqual([[], [], []]);
    expect(s.state.logins).toBe(1);
    expect(keeper.renewing).toBe(false);
  });

  it('a retry that fails again is an error and the keeper gives up, not another login', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    const reasons: string[] = [];
    keeper.arm(async () => { s.state.logins += 1; /* signed in, but the server still refuses */ }, (r) => reasons.push(r));
    s.state.good = false;
    await expect(keeper.client.inbox()).rejects.toMatchObject({ status: 401 });
    await expect(keeper.client.inbox()).rejects.toMatchObject({ status: 401 });
    expect(s.state.logins).toBe(1);
    expect(reasons).toHaveLength(1);
  });

  it('a failed sign-in gives the reason in plain words, keeps the viewer concealed, and never retries', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    const reasons: string[] = [];
    keeper.arm(async () => { throw new ApiError(401, 'Signing in failed: this device’s key was not accepted for that name.'); }, (r) => reasons.push(r));
    s.state.good = false;
    await expect(keeper.client.inbox()).rejects.toBeInstanceOf(ApiError);
    expect(reasons).toEqual(['Your session ended and signing in again did not work. Signing in failed: this device’s key was not accepted for that name.']);
    expect(keeper.renewing).toBe(true);
    await expect(keeper.client.inbox()).rejects.toMatchObject({ status: 401 });
    expect(reasons).toHaveLength(1);
  });

  it('before it is armed, or after disarm, a 401 is just an error and nothing signs in', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    s.state.good = false;
    await expect(keeper.client.inbox()).rejects.toMatchObject({ status: 401 });
    keeper.arm(async () => { s.state.logins += 1; }, () => {});
    keeper.disarm();
    await expect(keeper.client.inbox()).rejects.toMatchObject({ status: 401 });
    expect(s.state.logins).toBe(0);
    expect(keeper.renewing).toBe(false);
  });

  it('a push socket closed for its token (reported as a lost session) renews and reopens the channel', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    let logins = 0;
    keeper.arm(async () => { logins += 1; }, () => {});
    keeper.client.connect(() => {}, () => {});
    expect(s.sockets).toHaveLength(1);
    s.state.lost();
    expect(keeper.renewing).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(logins).toBe(1);
    expect(s.sockets[0]!.closed).toBe(true);
    expect(s.sockets).toHaveLength(2);
    expect(keeper.renewing).toBe(false);
  });

  it('a connection its owner stopped is not reopened', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    keeper.arm(async () => {}, () => {});
    const stop = keeper.client.connect(() => {}, () => {});
    stop();
    s.state.lost();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(s.sockets).toHaveLength(1);
  });

  it('listeners hear when renewing starts and ends', async () => {
    const s = scripted();
    const keeper = createSessionKeeper(s.make, explain);
    keeper.arm(async () => {}, () => {});
    const seen: boolean[] = [];
    keeper.subscribe(() => seen.push(keeper.renewing));
    s.state.lost();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([true, false]);
  });
});
