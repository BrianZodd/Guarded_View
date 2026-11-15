import { RESTRICTION_TYPES, type AuditEntry, type PackageView, type RestrictionType } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';
import type { SourceRequest } from '../ss1/sourceRequests.ts';

/**
 * FR-25: the server pushes a permit request live and replays nothing, so a sender who was offline
 * rebuilds what is still open from the audit log: the latest PERMIT_REQUEST per package and recipient
 * with no PERMIT_RESPONSE after it. Control information only; nothing here authorizes anything.
 */

const isTypeList = (v: unknown): v is RestrictionType[] =>
  Array.isArray(v) && v.every((t) => (RESTRICTION_TYPES as readonly unknown[]).includes(t));

const pairKey = (packageId: string, viewerId: string) => JSON.stringify([packageId, viewerId]);

/** The requests still open on `livePackages` (packages this account sent that are not withdrawn). */
export function pendingRequests(rows: readonly AuditEntry[], livePackages: ReadonlySet<string>): SourceRequest[] {
  const open = new Map<string, { seq: number; request: SourceRequest }>();
  const answeredAt = new Map<string, number>();

  for (const row of rows) {
    if (!livePackages.has(row.packageId)) continue;
    const d = row.detail;
    if (row.kind === 'PERMIT_RESPONSE' && typeof d['viewerId'] === 'string') {
      const k = pairKey(row.packageId, d['viewerId']);
      answeredAt.set(k, Math.max(row.seq, answeredAt.get(k) ?? 0));
    } else if (row.kind === 'PERMIT_REQUEST') {
      // The recipient reports as themselves, so the row's actor must be the viewer it names.
      if (d['viewerId'] !== row.actorId || typeof d['at'] !== 'number' || !Number.isSafeInteger(d['at']) || d['at'] < 0 || !isTypeList(d['unmet'])) continue;
      const k = pairKey(row.packageId, row.actorId);
      if ((open.get(k)?.seq ?? -1) < row.seq) {
        open.set(k, { seq: row.seq, request: { packageId: row.packageId, viewerId: row.actorId, at: d['at'], unmet: [...d['unmet']] } });
      }
    }
  }
  return [...open.entries()].filter(([k, v]) => v.seq > (answeredAt.get(k) ?? 0)).map(([, v]) => v.request);
}

/** The slice of the controller this needs: the same `receive` a live push goes through. */
interface RequestSink { receive(message: unknown): void }

/**
 * Reads the audit log and the account's packages, then feeds each open request to `sink` as a source
 * push, so it dedupes against live ones by timestamp. `answered` hides a pair answered here after the
 * read began. Resolves to how many were fed; a failed read rejects and feeds nothing.
 */
export async function restoreRequests(
  api: Pick<ApiClient, 'audit' | 'inbox'>, self: string, sink: RequestSink,
  answered: (packageId: string, viewerId: string) => boolean = () => false,
): Promise<number> {
  const [rows, packages] = await Promise.all([api.audit(), api.inbox()]);
  const live = new Set(packages.filter((p: PackageView) => p.senderId === self && !p.revoked).map((p) => p.id));
  let fed = 0;
  for (const r of pendingRequests(rows, live)) {
    if (answered(r.packageId, r.viewerId)) continue;
    try {
      sink.receive({ channel: 'source', packageId: r.packageId, event: { kind: 'PERMIT_REQUEST', at: r.at, viewerId: r.viewerId, unmet: r.unmet } });
      fed += 1;
    } catch { /* an over-full or malformed entry is dropped, never acted on */ }
  }
  return fed;
}
