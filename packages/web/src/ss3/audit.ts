import type { AuditRecord, SourceEvent } from '@guarded-view/core';

/**
 * The access decision log (FR-17, NFR-12). Every tick's decision is kept in memory for the
 * measurement screen; only the two state changes the sender cares about leave the device from here
 * (`DISPLAYED`, `CONCEALED`), never a per-tick record, and never a summary or a frame. `REFUSED` and
 * `PERMIT_REQUEST` are the hook's to send: only it holds the assessment the summary and the one
 * RECORD_SA frame come from (invariant 4), so this ring and these records never see either.
 */

/** Ring size. 500 ticks is a little under 17 minutes of viewing at TICK_MS. */
export const AUDIT_LIMIT = 500;

export type SendEvent = (packageId: string, event: SourceEvent) => Promise<void>;

const records: AuditRecord[] = [];
/** Per package, the display state the server has been told about. */
const posted = new Map<string, boolean>();

export function recordDecision(record: AuditRecord, send: SendEvent): void {
  records.push(record);
  if (records.length > AUDIT_LIMIT) records.splice(0, records.length - AUDIT_LIMIT);

  const visible = record.state === 'VISIBLE';
  const was = posted.get(record.packageId) ?? false;
  if (visible === was) return;

  const event: SourceEvent = visible
    ? { kind: 'DISPLAYED', at: record.at, viewerId: record.viewerId }
    : { kind: 'CONCEALED', at: record.at, viewerId: record.viewerId, unmet: record.unmet };
  // Optimistic so a slow POST cannot double-send; a failure rolls back and the next tick retries.
  posted.set(record.packageId, visible);
  void send(record.packageId, event).catch(() => {
    posted.set(record.packageId, was);
  });
}

export function auditRecords(): readonly AuditRecord[] {
  return records;
}

export function resetAudit(): void {
  records.length = 0;
  posted.clear();
}
