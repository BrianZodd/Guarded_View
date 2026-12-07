import { useCallback, useEffect, useRef, useState } from 'react';
import { describeRestriction, type PackageSummary } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';
import { InboxIcon, PlusIcon, SendIcon } from './icons.tsx';
import { LevelBadge } from './LevelBadge.tsx';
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
  /** Changes when the app wants the list re-read (the Inbox button pressed again, a package arrived). */
  refresh?: number;
  /** Called after a sent item was withdrawn, so the app can drop requests still open for it. */
  onWithdrawn?(id: string): void;
}

/** The restrictions of a package as one plain sentence list, in the recipient's own words (FR-02). */
export function restrictionSummary(pkg: PackageSummary): string {
  return pkg.restrictions.restrictions.map(describeRestriction).join(' ');
}

/** "Today, 3:04 PM" or "Nov 21, 3:04 PM": enough to tell sends apart at a glance. */
function when(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `Today, ${time}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

export function Inbox({ api, self, lastSent = null, refresh = 0, onOpen, onCompose, onWithdrawn }: InboxProps) {
  const [items, setItems] = useState<PackageSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The sent item whose "Withdraw" was pressed and is waiting for a second confirming press.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Newest read wins: answers that arrive out of order, or after the screen closed, are ignored.
  const newest = useRef(0);
  const load = useCallback((live: () => boolean = () => true) => {
    const mine = ++newest.current;
    const current = () => live() && mine === newest.current;
    setError(null);
    api.inbox().then(
      (list) => { if (current()) setItems(list); },
      () => { if (current()) setError('The inbox could not be loaded. Check the connection and try again.'); },
    );
  }, [api]);

  useEffect(() => {
    let open = true;
    load(() => open);
    // A withdrawal or a new package pushed by the server shows up at once, without a reload (FR-24, M4).
    const disconnect = api.connect((message) => {
      if (message.channel === 'recipient' && ('revoked' in message || 'arrived' in message) && open) load(() => open);
    }, onReconnect(() => { if (open) load(() => open); }));
    // Pushes are not replayed, so a page that was in the background reads again when it returns.
    const onVisible = (): void => { if (open && document.visibilityState === 'visible') load(() => open); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      open = false;
      disconnect();
      document.removeEventListener('visibilitychange', onVisible);
    };
    // `refresh` re-runs this effect, which reads the list again.
  }, [api, load, refresh]);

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
      <div className="page-head">
        <h1>Inbox</h1>
        <button type="button" className="with-icon" onClick={onCompose}><PlusIcon />Protect something</button>
      </div>
      {lastSent && <p className="toast" role="status">{lastSent}</p>}

      {error && (
        <section className="card">
          <p className="bad">{error}</p>
          <button type="button" onClick={() => load()}>Try again</button>
        </section>
      )}
      {!error && !items && <section className="card"><p className="note" role="status">Loading…</p></section>}

      {items && (
        <>
          <section className="card" aria-labelledby="received-heading">
            <h2 id="received-heading">Received</h2>
            {received.length === 0 ? (
              <div className="empty"><InboxIcon /><p className="note">Nothing has been sent to you yet.</p></div>
            ) : (
              <ul className="items">
                {received.map((pkg) => (
                  <li key={pkg.id} className={pkg.revoked ? 'revoked' : undefined}>
                    <span className="avatar" aria-hidden="true">{pkg.senderId.charAt(0).toUpperCase()}</span>
                    <div className="item-body">
                      <div className="item-title">
                        <strong>{pkg.title}</strong>
                        {pkg.revoked ? <span className="badge">Withdrawn</span> : <LevelBadge set={pkg.restrictions} />}
                      </div>
                      <span className="note">from {pkg.senderId} · {when(pkg.createdAt)}</span>
                      <p className="note rules">{restrictionSummary(pkg)}</p>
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
            {sent.length === 0 ? (
              <div className="empty"><SendIcon /><p className="note">You have not sent anything yet.</p></div>
            ) : (
              <ul className="items">
                {sent.map((pkg) => (
                  <li key={pkg.id} className={pkg.revoked ? 'revoked' : undefined}>
                    <div className="item-body">
                      <div className="item-title">
                        <strong>{pkg.title}</strong>
                        {pkg.revoked ? <span className="badge">Withdrawn</span> : <LevelBadge set={pkg.restrictions} />}
                      </div>
                      <span className="note">{when(pkg.createdAt)}</span>
                      <p className="note rules">{restrictionSummary(pkg)}</p>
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
            {revokeError && <p className="bad" role="alert">{revokeError}</p>}
          </section>
        </>
      )}
    </main>
  );
}
