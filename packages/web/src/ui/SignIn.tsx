import { useState, type FormEvent } from 'react';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import type { createDeviceIdentity } from '../ss1/deviceIdentity.ts';

/**
 * Registration and sign-in (FR-13, FR-14). One browser profile holds one account's device keys: a new
 * name registers this device's public keys, "Sign in" proves the keys already here. Nothing falls back
 * to another identity or to fresh keys, and signing out never clears the keys, because that would
 * lose every package already delivered to this device.
 */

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
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(mode: 'register' | 'login'): Promise<void> {
    const id = name.trim();
    if (!id || busy) return;
    setBusy(true);
    setError(null);
    try {
      try {
        await device[mode](api, id);
      } catch (err) {
        // Registration stored the account but its sign-in failed: finish with the same name and keys, never register again.
        if (mode === 'register' && err instanceof ApiError && err.status === 401) await device.login(api, id);
        else throw err;
      }
      onSignedIn(id);
    } catch (err) {
      setError(explainSignInError(err));
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Guarded View</h1>
      <form
        className="card"
        onSubmit={(e: FormEvent) => { e.preventDefault(); void submit('login'); }}
        aria-label="Sign in or create an account"
      >
        {notice && <p className="note" role="status">{notice}</p>}
        <label className="field">
          Account name
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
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
          <button type="button" className="secondary" disabled={busy || !name.trim()} onClick={() => void submit('register')}>Create account</button>
          <button type="submit" disabled={busy || !name.trim()}>Sign in</button>
        </div>
        {busy && <p className="note" role="status">Working…</p>}
        {error && <p className="bad" role="alert">{error}</p>}
      </form>
    </main>
  );
}
