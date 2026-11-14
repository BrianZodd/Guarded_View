import type { DatabaseSync } from 'node:sqlite';
import type { AuditEntry, AuditKind } from '@guarded-view/core';
import { json, type Handler } from './router.ts';

/**
 * FR-17, NFR-12: the read side of the audit log. The sender sees every row on packages they sent,
 * which is how they learn who asked for a key and what was refused; everyone else sees only the
 * rows of their own actions. The server returns rows as stored and decides nothing (invariant 6).
 */

// Newest rows win when a long-lived account has more than this; rows are pruned at 90 days anyway (NFR-25).
const MAX_RECORDS = 500;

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
