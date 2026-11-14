import { useCallback, useEffect, useState } from 'react';
import { describeRestriction, type PackageView } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';
import { onReconnect } from './pushHub.ts';

/**
 * The inbox (WBS 14.1, BLUEPRINT.md Stage 6): two lists, "Received" and "Sent". Received items open
 * in the protected viewer; sent items can be withdrawn by their sender (FR-24). Only titles,
 * senders and restrictions are shown here: nothing in a list is ever decrypted.
 */

interface InboxProps {
  api: Pick<ApiClient, 'inbox' | 'revoke' | 'connect'>;
  /** The signed-in account, which splits the list into received and sent. */
  self: string;
  /** A one-line confirmation of the last send, if any. */
  lastSent?: string | null;
  onOpen(id: string): void;
  onCompose(): void;
  /** Called after a sent item was withdrawn, so the app can drop requests still open for it. */
  onWithdrawn?(id: string): void;
}

/** The restrictions of a package as one plain sentence list, in the recipient's own words (FR-02). */
export function restrictionSummary(pkg: PackageView): string {
  return pkg.restrictions.restrictions.map(describeRestriction).join(' ');
}

export function Inbox({ api, self, lastSent = null, onOpen, onCompose, onWithdrawn }: InboxProps) {
  const [items, setItems] = useState<PackageView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The sent item whose "Withdraw" was pressed and is waiting for a second confirming press.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Load (or reload) the list; an answer that arrives after the screen closed is ignored.
  const load = useCallback((live: () => boolean = () => true) => {
    setError(null);
    api.inbox().then(
      (list) => { if (live()) setItems(list); },
      () => { if (live()) setError('The inbox could not be loaded. Check the connection and try again.'); },
    );
  }, [api]);

  useEffect(() => {
    let open = true;
    load(() => open);
    // A withdrawal pushed by a sender shows up at once, without waiting for a reload (FR-24).
    const disconnect = api.connect((message) => {
      if ('revoked' in message && open) load(() => open);
    }, onReconnect(() => { if (open) load(() => open); }));
    return () => {
      open = false;
      disconnect();
    };
  }, [api, load]);

  /** Second press of "Withdraw": revoke on the server, then reload so the badge appears. */
  async function withdraw(id: string): Promise<void> {
    setConfirming(null);
    setRevokeError(null);
    try {
      await api.revoke(id);
      onWithdrawn?.(id);
      load();
    } catch {
      setRevokeError('It could not be withdrawn. Check the connection and try again.');
    }
  }

  const received = items?.filter((p) => p.senderId !== self) ?? [];
  const sent = items?.filter((p) => p.senderId === self) ?? [];

  return (
    <main>
      <h1>Inbox</h1>
      {lastSent && <p className="note" role="status">{lastSent}</p>}

      {error && (
        <section className="card">
          <p className="bad">{error}</p>
          <button type="button" onClick={() => load()}>Try again</button>
        </section>
      )}
      {!error && !items && <section className="card"><p>Loading…</p></section>}

      {items && (
        <>
          <section className="card" aria-labelledby="received-heading">
            <h2 id="received-heading">Received</h2>
            {received.length === 0 ? <p className="note">Nothing has been sent to you yet.</p> : (
              <ul className="items">
                {received.map((pkg) => (
                  <li key={pkg.id}>
                    <div>
                      <strong>{pkg.title}</strong> <span className="note">from {pkg.senderId}</span>
                      {pkg.revoked && <span className="badge">Withdrawn</span>}
                      <p className="note">{restrictionSummary(pkg)}</p>
                    </div>
                    {/* A withdrawn item cannot be opened; the badge says why. */}
                    <button type="button" disabled={pkg.revoked} onClick={() => onOpen(pkg.id)}>Open</button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card" aria-labelledby="sent-heading">
            <h2 id="sent-heading">Sent</h2>
            {sent.length === 0 ? <p className="note">You have not sent anything yet.</p> : (
              <ul className="items">
                {sent.map((pkg) => (
                  <li key={pkg.id}>
                    <div>
                      <strong>{pkg.title}</strong>
                      {pkg.revoked && <span className="badge">Withdrawn</span>}
                      <p className="note">{restrictionSummary(pkg)}</p>
                    </div>
                    {!pkg.revoked && (confirming === pkg.id ? (
                      <div className="confirm">
                        <span>Withdraw it from everyone?</span>
                        <span>
                          <button type="button" className="secondary" onClick={() => setConfirming(null)}>No</button>{' '}
                          <button type="button" className="danger" onClick={() => void withdraw(pkg.id)}>Yes, withdraw</button>
                        </span>
                      </div>
                    ) : (
                      <button type="button" className="secondary" onClick={() => setConfirming(pkg.id)}>Withdraw</button>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {revokeError && <p className="bad">{revokeError}</p>}
          </section>
        </>
      )}

      <button type="button" onClick={onCompose}>Protect something</button>
    </main>
  );
}
