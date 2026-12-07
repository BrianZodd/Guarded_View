import { useEffect, useMemo, useState } from 'react';
import type { PackageSummary, PermitResponse } from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import type { SourceRequest } from '../ss1/sourceRequests.ts';
import { typeLabel } from './auditText.ts';
import { BellIcon } from './icons.tsx';
import { RestrictionBuilder } from './RestrictionBuilder.tsx';
import { buildRestrictionSet, draftFromSet, emptyDraft, type RestrictionDraft } from './restrictionForm.ts';
import { describeSituation, frameSrc } from './situationText.ts';

/**
 * The sender's side of a permit request (patent 730-736, FR-25): who asked, for which package, which
 * restrictions are unmet, what their device saw, and the sender's choice. The situation, and the one
 * picture a RECORD_SA package may add, live only in the request held in memory: the server keeps
 * neither, so a request rebuilt after the sender was offline says so. A request leaves the list only
 * after the answer was delivered (the controller's rule); a failure keeps it so the sender can try again.
 */

interface SenderPromptProps {
  api: Pick<ApiClient, 'inbox' | 'users' | 'revoke'>;
  self: string;
  requests: SourceRequest[];
  respond(packageId: string, viewerId: string, permit: PermitResponse): Promise<void>;
  /** Called after a withdrawal succeeded, so open requests for that package can be dropped from view. */
  onWithdrawn(packageId: string): void;
  /** Called when the server refused an answer because the package was withdrawn, so the list can be re-read. */
  onGone?: () => void;
}

export function SenderPrompt({ api, self, requests, respond, onWithdrawn, onGone }: SenderPromptProps) {
  const [packages, setPackages] = useState<Map<string, PackageSummary> | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let live = true;
    api.inbox().then(
      (list) => { if (live) { setPackages(new Map(list.map((p) => [p.id, p]))); setLoadError(false); } },
      () => { if (live) setLoadError(true); },
    );
    return () => { live = false; };
  }, [api, requests.length]);

  return (
    <main>
      <h1>Unlock requests</h1>
      {loadError && <p className="note" role="status">The package details could not be loaded, so only keeping it locked is possible for now.</p>}
      {requests.length === 0 && <section className="card"><div className="empty"><BellIcon /><p className="note">No one is waiting for you to unlock anything.</p></div></section>}
      {requests.map((r) => (
        <RequestCard
          key={`${r.packageId}/${r.viewerId}`}
          api={api}
          self={self}
          request={r}
          pkg={packages?.get(r.packageId) ?? null}
          respond={respond}
          onWithdrawn={onWithdrawn}
          {...(onGone ? { onGone } : {})}
        />
      ))}
    </main>
  );
}

interface CardProps {
  api: SenderPromptProps['api'];
  self: string;
  request: SourceRequest;
  pkg: PackageSummary | null;
  respond: SenderPromptProps['respond'];
  onWithdrawn(packageId: string): void;
  onGone?: () => void;
}

function RequestCard({ api, self, request, pkg, respond, onWithdrawn, onGone }: CardProps) {
  const [selected, setSelected] = useState<string[]>(request.unmet);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [draft, setDraft] = useState<RestrictionDraft>(emptyDraft);
  const [people, setPeople] = useState<string[]>([]);

  // A newer request for the same recipient may change what is unmet.
  const unmetKey = request.unmet.join();
  useEffect(() => { setSelected(request.unmet); }, [request.at, unmetKey]);

  const built = useMemo(() => buildRestrictionSet(draft), [draft]);

  /** Runs one transport call; the controller removes the request only if it succeeds. */
  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not go through. The request is still here; try again.');
      // 409: the package was withdrawn, so the server lists nothing open for it any more.
      if (err instanceof ApiError && err.status === 409) onGone?.();
    } finally {
      setBusy(false);
    }
  }

  const answer = (permit: PermitResponse) => run(() => respond(request.packageId, request.viewerId, permit));

  function startEdit(): void {
    if (!pkg) return;
    setDraft(draftFromSet(pkg.restrictions));
    setEditing(true);
    api.users().then((list) => setPeople(list.map((a) => a.id).filter((id) => id !== self).sort()), () => setPeople([]));
  }

  const allTypes = pkg?.restrictions.restrictions.map((r) => r.type) ?? [];
  const title = pkg?.title ?? 'a package';

  return (
    <section className="card request" aria-label={`Unlock request from ${request.viewerId}`}>
      <h2>{request.viewerId} asked you to unlock “{title}”</h2>
      <p className="note">{new Date(request.at).toLocaleString()}</p>
      {request.summary ? (
        <div className="situation" aria-label="What their device saw">
          <ul>{describeSituation(request.summary).map((line) => <li key={line}>{line}</li>)}</ul>
          {request.frameJpeg && (
            <>
              <img className="gv-frame" src={frameSrc(request.frameJpeg)} alt="A small picture of their surroundings, sent with this request" />
              <p className="note">The picture is kept only while this request is open.</p>
            </>
          )}
        </div>
      ) : (
        <p className="note">Details of their surroundings were sent while you were offline and are not kept.</p>
      )}
      <fieldset className="checklist" disabled={busy}>
        <legend>Not satisfied on their device</legend>
        {request.unmet.map((type) => (
          <label key={type}>
            <input
              type="checkbox"
              checked={selected.includes(type)}
              onChange={(e) => setSelected((s) => (e.target.checked ? [...s, type] : s.filter((t) => t !== type)))}
            />
            {typeLabel(type)}
          </label>
        ))}
      </fieldset>

      <div className="actions wrap">
        <button type="button" disabled={busy || selected.length === 0} onClick={() => void answer({ decision: 'REMOVE', remove: request.unmet.filter((t) => selected.includes(t)) })}>
          Remove selected
        </button>
        <button type="button" disabled={busy || allTypes.length === 0} onClick={() => void answer({ decision: 'REMOVE', remove: allTypes })}>
          Remove all restrictions
        </button>
        <button type="button" className="secondary" disabled={busy || !pkg} onClick={startEdit}>Edit restrictions</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void answer({ decision: 'DENY' })}>Keep it locked</button>
      </div>

      {editing && (
        <div>
          <RestrictionBuilder
            draft={draft}
            setDraft={setDraft}
            errors={built.ok ? {} : built.errors}
            built={built.ok ? built.set : null}
            people={people}
            recipients={[request.viewerId]}
          />
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
            <button type="button" disabled={busy || !built.ok} onClick={() => { if (built.ok) void answer({ decision: 'REPLACE', restrictions: built.set }); }}>
              Send these restrictions
            </button>
          </div>
        </div>
      )}

      <div className="actions danger-zone">
        {confirmWithdraw ? (
          <>
            <span>Withdraw “{title}” from everyone?</span>
            <span>
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmWithdraw(false)}>No</button>{' '}
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => void run(async () => { await api.revoke(request.packageId); onWithdrawn(request.packageId); })}
              >
                Yes, withdraw
              </button>
            </span>
          </>
        ) : (
          <button type="button" className="danger" disabled={busy} onClick={() => setConfirmWithdraw(true)}>Withdraw package</button>
        )}
      </div>
      {error && <p className="bad" role="alert">{error}</p>}
    </section>
  );
}
