import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import type { createDeviceIdentity } from '../ss1/deviceIdentity.ts';
import { BrandMark } from './BrandMark.tsx';

/**
 * Registration and sign-in (FR-13, FR-14). One browser profile holds one account's device keys: a new
 * name registers this device's public keys, "Sign in" proves the keys already here. Nothing falls back
 * to another identity or to fresh keys, and signing out never clears the keys, because that would
 * lose every package already delivered to this device.
 */

// The name this device has registered but not yet signed in to. Only a name, never a key or a token.
const PENDING_KEY = 'gv.pendingRegistration';

function readPending(): string | null {
  try { return globalThis.localStorage?.getItem(PENDING_KEY) ?? null; } catch { return null; }
}

function writePending(name: string | null): void {
  try {
    if (name === null) globalThis.localStorage?.removeItem(PENDING_KEY);
    else globalThis.localStorage?.setItem(PENDING_KEY, name);
  } catch { /* the screen still steers from its own state */ }
}

export type Device = Pick<ReturnType<typeof createDeviceIdentity>, 'register' | 'login'>;

interface SignInProps {
  api: ApiClient;
  device: Device;
  /** A name to start with: the account that was signed out, or the one a failed restore found. */
  initialName?: string;
  /** Said above the form, e.g. why the automatic sign-in did not happen. */
  notice?: string | null;
  onSignedIn(id: string): void;
}

/** Plain words for whatever went wrong (NFR-19); storage and identity errors come from SS1, not the server. */
export function explainSignInError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  const message = err instanceof Error ? err.message : '';
  if (message === 'device already belongs to another account') {
    return 'This browser already holds the keys of a different account. Sign in with that account’s name, or use another browser profile or device for a new one.';
  }
  if (message === 'invalid account name') {
    return 'Use lowercase letters, digits, and . _ @ - only (up to 64 characters), starting with a letter or digit.';
  }
  return `This browser’s key storage did not work${message ? ` (${message})` : ''}. Nothing was changed; no other identity was used.`;
}

export function SignIn({ api, device, initialName = '', notice = null, onSignedIn }: SignInProps) {
  // A registration that went through but whose sign-in did not: from then on this device may only sign in as that name.
  const [pending, setPending] = useState<string | null>(readPending);
  const [name, setName] = useState(pending ?? initialName);
  const nameId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(mode: 'register' | 'login'): Promise<void> {
    const id = (pending ?? name).trim();
    if (!id || busy) return;
    setBusy(true);
    setError(null);
    // Tells registration apart from the sign-in that follows it, so only a registration that went through is remembered.
    const tracked = {
      register: async (identity: Parameters<ApiClient['register']>[0]) => {
        await api.register(identity);
        writePending(identity.id);
        setPending(identity.id);
      },
      login: api.login.bind(api),
    };
    try {
      try {
        if (pending !== null || mode === 'login') await device.login(tracked, id);
        else await device.register(tracked, id);
      } catch (err) {
        // Registration stored the account but its sign-in failed: finish with the same name and keys, never register again.
        if (mode === 'register' && err instanceof ApiError && err.status === 401) await device.login(tracked, id);
        else throw err;
      }
      writePending(null);
      setPending(null);
      onSignedIn(id);
    } catch (err) {
      const said = explainSignInError(err);
      setError(mode === 'register' && err instanceof ApiError && err.status === 409 ? `${said} If you made it on this device, press Sign in instead.` : said);
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <h1><BrandMark full /></h1>
      <p className="lede">Share photos that only open for the right person, in the right room.</p>
      <form
        className="card"
        onSubmit={(e: FormEvent) => { e.preventDefault(); void submit('login'); }}
        aria-label="Sign in or create an account"
      >
        {notice && <p className="note" role="status">{notice}</p>}
        {pending !== null && (
          <p className="note" role="status">
            “{pending}” was created on this device, but signing in did not finish. Press Sign in to finish; this
            device’s keys belong to that name, so it cannot create a different account.
          </p>
        )}
        <label className="field" htmlFor={nameId}>
          Account name
          <input
            id={nameId}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy || pending !== null}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            maxLength={64}
          />
        </label>
        <p className="note">
          New here? Pick a name and create the account; this device’s keys are made and kept in this browser.
          Already registered on this device? Sign in with the same name.
        </p>
        <div className="actions">
          <button type="button" className="secondary" disabled={busy || pending !== null || !name.trim()} onClick={() => void submit('register')}>Create account</button>
          <button type="submit" disabled={busy || !name.trim()}>Sign in</button>
        </div>
        {busy && <p className="note" role="status"><span className="spinner" aria-hidden="true" /> Working…</p>}
        {error && <p className="bad" role="alert">{error}</p>}
      </form>
    </main>
  );
}
