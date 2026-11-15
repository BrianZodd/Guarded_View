import type { DatabaseSync } from 'node:sqlite';
import type { AuditEntry, AuditKind, OpenPermitRequest, RestrictionType } from '@guarded-view/core';
import { json, type Handler } from './router.ts';

/**
 * FR-17, NFR-12: the read side of the audit log. The sender sees every row on packages they sent,
 * which is how they learn who asked for a key and what was refused; everyone else sees only the
 * rows of their own actions. The server returns rows as stored and decides nothing (invariant 6).
 */

// Newest rows win when a long-lived account has more than this; rows are pruned at 90 days anyway (NFR-25).
const MAX_RECORDS = 500;

// One party repeating the same action on the same package inside this window updates one row instead of adding rows.
export const AUDIT_COALESCE_MS = 60 * 1000;

/**
 * Appends an audit row, unless the same actor already has a row of this kind on this package from the
 * last minute, in which case that row takes the new time and detail. A loop of identical calls therefore
 * costs one row, not one per call. A permit request or answer never merges across a later permit row for
 * the same viewer, so "answered after asked" stays readable from the sequence numbers.
 */
export function writeAudit(
  db: DatabaseSync, packageId: string, actorId: string, kind: AuditKind, detail: Record<string, unknown>, now = Date.now(),
): void {
  const viewer = typeof detail['viewerId'] === 'string' ? detail['viewerId'] : null;
  const recent = db.prepare(`
    SELECT a.seq FROM audit a
    WHERE a.package_id = ? AND a.actor_id = ? AND a.kind = ? AND a.at >= ?
      AND json_extract(a.detail_json, '$.viewerId') IS ?
      AND NOT (? IN ('PERMIT_REQUEST', 'PERMIT_RESPONSE') AND EXISTS (
        SELECT 1 FROM audit x WHERE x.package_id = a.package_id AND x.seq > a.seq
          AND x.kind IN ('PERMIT_REQUEST', 'PERMIT_RESPONSE') AND json_extract(x.detail_json, '$.viewerId') IS ?))
    ORDER BY a.seq DESC LIMIT 1`).get(packageId, actorId, kind, now - AUDIT_COALESCE_MS, viewer, kind, viewer) as { seq: number } | undefined;
  if (recent) {
    db.prepare('UPDATE audit SET at = ?, detail_json = ? WHERE seq = ?').run(now, JSON.stringify(detail), recent.seq);
    return;
  }
  db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)')
    .run(now, packageId, actorId, kind, JSON.stringify(detail));
}

interface AuditRow {
  seq: number;
  at: number;
  package_id: string;
  actor_id: string;
  kind: string;
  detail_json: string;
}

/** The rows `accountId` may read, oldest first. */
export function listAudit(db: DatabaseSync, accountId: string): AuditEntry[] {
  const rows = db.prepare(`
    SELECT seq, at, package_id, actor_id, kind, detail_json FROM audit
    WHERE actor_id = ? OR package_id IN (SELECT id FROM packages WHERE sender_id = ?)
    ORDER BY seq DESC LIMIT ?`).all(accountId, accountId, MAX_RECORDS) as unknown as AuditRow[];
  return rows.reverse().map((r) => ({
    seq: r.seq, at: r.at, packageId: r.package_id, actorId: r.actor_id, kind: r.kind as AuditKind,
    detail: JSON.parse(r.detail_json) as Record<string, unknown>,
  }));
}

/** GET /api/audit (token). */
export const readAudit: Handler = ({ res, db, accountId }) => {
  json(res, 200, { records: listAudit(db, accountId ?? '') });
};

/**
 * The permit requests `accountId` has not answered yet: per package it sent (and has not withdrawn) and
 * viewer, the newest PERMIT_REQUEST with no PERMIT_RESPONSE after it. Read straight from the log, so it
 * does not depend on the newest-500 window of `listAudit`.
 */
export function listOpenRequests(db: DatabaseSync, accountId: string): OpenPermitRequest[] {
  const rows = db.prepare(`
    SELECT a.package_id, a.actor_id, a.detail_json FROM audit a
    JOIN packages p ON p.id = a.package_id AND p.sender_id = ? AND p.revoked_at IS NULL
    WHERE a.kind = 'PERMIT_REQUEST'
      AND a.seq = (SELECT MAX(n.seq) FROM audit n WHERE n.package_id = a.package_id AND n.actor_id = a.actor_id AND n.kind = 'PERMIT_REQUEST')
      AND NOT EXISTS (SELECT 1 FROM audit r WHERE r.package_id = a.package_id AND r.kind = 'PERMIT_RESPONSE'
                        AND json_extract(r.detail_json, '$.viewerId') = a.actor_id AND r.seq > a.seq)
    ORDER BY a.seq`).all(accountId) as unknown as { package_id: string; actor_id: string; detail_json: string }[];
  const open: OpenPermitRequest[] = [];
  for (const row of rows) {
    const d = JSON.parse(row.detail_json) as Record<string, unknown>;
    // Stored by sourceEvent after validation; a row that does not fit is skipped, never guessed at.
    if (typeof d['at'] !== 'number' || !Array.isArray(d['unmet'])) continue;
    open.push({ packageId: row.package_id, viewerId: row.actor_id, at: d['at'], unmet: d['unmet'] as RestrictionType[] });
  }
  return open;
}

/** GET /api/requests (token): the caller's unanswered permit requests, oldest first. */
export const readRequests: Handler = ({ res, db, accountId }) => {
  json(res, 200, { requests: listOpenRequests(db, accountId ?? '') });
};
