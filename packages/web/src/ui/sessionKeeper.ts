import type { PushMessage } from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';

/**
 * NFR-14, NFR-22: the login token expires with no refresh. When a call is refused with 401, or the
 * push socket is closed with 4401, this signs in again with the device's own keys (no user input, never
 * new keys or another identity), once however many calls fail together, and retries the failed call
 * once. Whenever the login is not good, `renewing` is true so the screen can conceal the viewer; if
 * the new sign-in fails, `onFailed` hands the person back to the sign-in screen.
 */

export interface SessionKeeper {
  /** The client to give screens: calls survive an expiry; `register` and `login` pass straight through. */
  client: ApiClient;
  /** Starts guarding. `relogin` signs in again with the device keys; `onFailed` gets a plain-words reason. */
  arm(relogin: () => Promise<void>, onFailed: (reason: string) => void): void;
  /** Stops guarding: later 401s surface as errors. Call on sign-out. */
  disarm(): void;
  /** True from the moment the login is lost until a new one is in place (or the keeper gave up). */
  readonly renewing: boolean;
  subscribe(listener: () => void): () => void;
}

const FAILED_PREFIX = 'Your session ended and signing in again did not work. ';

/**
 * `make` builds the real client and must wire the function it is given as its `onSessionLost`;
 * `explain` words an error from the sign-in attempt.
 */
export function createSessionKeeper(make: (onLost: () => void) => ApiClient, explain: (err: unknown) => string): SessionKeeper {
  const inner = make(() => lost());
  let relogin: (() => Promise<void>) | null = null;
  let onFailed: ((reason: string) => void) | null = null;
  let renewing = false;
  // Bumped by each successful sign-in, so a call that failed on the old token only retries.
  let generation = 0;
  let inflight: Promise<void> | null = null;
  // Retries in progress: a 401 on one of them is judged by `guard`, not renewed again.
  let retrying = 0;
  const listeners = new Set<() => void>();
  // Every open push connection, so each can be reopened on the new token.
  const connections = new Set<{ restart(): void }>();

  const setRenewing = (value: boolean): void => {
    if (renewing === value) return;
    renewing = value;
    for (const l of [...listeners]) l();
  };

  const signedOut = () => new ApiError(401, 'You are signed out. Sign in again, then try once more.');

  /** A renewal that did not work is final: no more attempts, and the app is told why. */
  function giveUp(why: string): void {
    const fail = onFailed;
    relogin = null;
    onFailed = null;
    setRenewing(true);
    fail?.(`${FAILED_PREFIX}${why}`);
  }

  async function run(): Promise<void> {
    const attempt = relogin;
    if (!attempt) throw signedOut();
    setRenewing(true);
    try {
      await attempt();
    } catch (err) {
      // Stay concealed (renewing stays true) until the app swaps to the sign-in screen.
      giveUp(explain(err));
      throw err instanceof ApiError ? err : signedOut();
    }
    generation += 1;
    for (const c of [...connections]) c.restart();
    setRenewing(false);
  }

  /** One sign-in at a time; a call that failed on an older token just waits for the current one. */
  function renew(seen: number): Promise<void> {
    if (seen !== generation) return Promise.resolve();
    inflight ??= run().finally(() => { inflight = null; });
    return inflight;
  }

  async function guard<T>(call: () => Promise<T>): Promise<T> {
    const seen = generation;
    try {
      return await call();
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401 || !relogin) throw err;
      await renew(seen);
      // The new login was refused too: stop here instead of signing in on every call.
      retrying += 1;
      try {
        return await call();
      } catch (again) {
        if (again instanceof ApiError && again.status === 401) giveUp('The server did not accept the new sign-in either.');
        throw again;
      } finally {
        retrying -= 1;
      }
    }
  }

  /** The login went away (401, expiry, 4401): nothing to renew with until armed, and a renewal already running covers it. */
  function lost(): void {
    if (!relogin || inflight || retrying > 0) return;
    setRenewing(true);
    void renew(generation).catch(() => {});
  }

  const client: ApiClient = {
    register: (identity) => inner.register(identity),
    login: (id, sign) => inner.login(id, sign),
    users: () => guard(() => inner.users()),
    send: (pkg) => guard(() => inner.send(pkg)),
    inbox: () => guard(() => inner.inbox()),
    getPackage: (id) => guard(() => inner.getPackage(id)),
    requestKey: (id) => guard(() => inner.requestKey(id)),
    revoke: (id) => guard(() => inner.revoke(id)),
    sendEvent: (id, event) => guard(() => inner.sendEvent(id, event)),
    reportViewers: (id, total) => guard(() => inner.reportViewers(id, total)),
    respondPermit: (id, viewerId, permit) => guard(() => inner.respondPermit(id, viewerId, permit)),
    audit: () => guard(() => inner.audit()),
    openRequests: () => guard(() => inner.openRequests()),
    connect(onMessage: (m: PushMessage) => void, onStatus) {
      let stopped = false;
      let close: (() => void) | null = null;
      const start = (): void => { close = inner.connect(onMessage, onStatus); };
      const connection = {
        restart(): void {
          if (stopped) return;
          close?.();
          start();
        },
      };
      connections.add(connection);
      start();
      return () => {
        stopped = true;
        connections.delete(connection);
        close?.();
      };
    },
  };

  return {
    client,
    arm(next, failed) {
      relogin = next;
      onFailed = failed;
      renewing = false;
    },
    disarm() {
      relogin = null;
      onFailed = null;
      setRenewing(false);
    },
    get renewing() { return renewing; },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
