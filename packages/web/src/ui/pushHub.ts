import type { PushMessage } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';

/**
 * One push channel for the whole signed-in app. Screens call `client.connect` as they always did,
 * but each call only subscribes here, so the server sees a single socket however many screens are
 * open. A subscriber hears the current status at once, then every change; messages missed while the
 * channel was down are never replayed (the server keeps permit and revoked state, so screens re-read
 * it when the status returns to connected). A drop never delivers anything.
 */
export interface PushHub {
  /** The ApiClient to hand to screens: every method is the real one except `connect`. */
  client: ApiClient;
  /** Opens the one real connection. Returns the function that closes it. */
  open(): () => void;
}

export function createPushHub(api: ApiClient): PushHub {
  const subscribers = new Set<{ onMessage(m: PushMessage): void; onStatus?: (up: boolean) => void }>();
  let status = false;

  const client: ApiClient = {
    ...api,
    connect(onMessage, onStatus) {
      const entry = { onMessage, ...(onStatus ? { onStatus } : {}) };
      subscribers.add(entry);
      onStatus?.(status);
      return () => { subscribers.delete(entry); };
    },
  };

  return {
    client,
    open() {
      const close = api.connect(
        (message) => { for (const s of [...subscribers]) s.onMessage(message); },
        (up) => {
          status = up;
          for (const s of [...subscribers]) s.onStatus?.(up);
        },
      );
      return () => {
        close();
        // The real client reports `false` on halt; this covers a client that does not.
        if (status) {
          status = false;
          for (const s of [...subscribers]) s.onStatus?.(false);
        }
      };
    },
  };
}

/** Wraps a status callback so it fires `reconnected` only on a return to connected after a loss. */
export function onReconnect(reconnected: () => void): (up: boolean) => void {
  let down = false;
  return (up) => {
    if (up && down) reconnected();
    down = !up;
  };
}
