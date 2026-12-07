import { useCallback, useEffect, useState } from 'react';
import type { AuditEntry } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';
import { auditDetail, auditKindWords } from './auditText.ts';
import { ActivityIcon } from './icons.tsx';

/**
 * The audit view (FR-17, NFR-12): what the server recorded about the packages this account sent and
 * the actions it took itself, newest first. Control information only; no content or keys exist here.
 */

interface AuditProps {
  api: Pick<ApiClient, 'audit' | 'inbox'>;
}

export function Audit({ api }: AuditProps) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((live: () => boolean = () => true) => {
    setError(null);
    // Titles are a convenience: if the inbox cannot be read, rows show a short id instead.
    const names = api.inbox().then((list) => new Map(list.map((p) => [p.id, p.title])), () => new Map<string, string>());
    Promise.all([api.audit(), names]).then(
      ([list, map]) => {
        if (!live()) return;
        setRows([...list].sort((a, b) => b.seq - a.seq));
        setTitles(map);
      },
      () => { if (live()) setError('The activity record could not be loaded. Check the connection and try again.'); },
    );
  }, [api]);

  useEffect(() => {
    let open = true;
    load(() => open);
    return () => { open = false; };
  }, [load]);

  return (
    <main>
      <div className="page-head">
        <h1>Activity</h1>
        <button type="button" className="secondary" onClick={() => load()}>Refresh</button>
      </div>
      {error && <section className="card"><p className="bad" role="alert">{error}</p></section>}
      {!error && !rows && <section className="card"><p className="note" role="status">Loading…</p></section>}
      {rows && rows.length === 0 && <section className="card"><div className="empty"><ActivityIcon /><p className="note">Nothing has been recorded yet.</p></div></section>}
      {rows && rows.length > 0 && (
        <section className="card" aria-label="Activity record">
          <ul className="items">
            {rows.map((r) => (
              <li key={r.seq}>
                <div>
                  <strong>{auditKindWords(r.kind)}</strong> <span className="note">by {r.actorId}</span>
                  <p className="note">
                    <time dateTime={new Date(r.at).toISOString()}>{new Date(r.at).toLocaleString()}</time>
                    {' · '}{titles.get(r.packageId) ?? `package ${r.packageId.slice(0, 8)}`}
                  </p>
                  {auditDetail(r) && <p className="note">{auditDetail(r)}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
