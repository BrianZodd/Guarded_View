import type { DatabaseSync } from 'node:sqlite';
import {
  RESTRICTION_TYPES, effectiveRestrictions, hasRestriction, isFrameJpeg, parseRestrictionSet, parseSaSummary,
  type PermitResponse, type RestrictionSet, type RestrictionType, type SourceEvent,
} from '@guarded-view/core';
import { writeAudit } from './audit.ts';
import { recordPermit } from './packages.ts';
import { HttpError, json, readJson, type Handler } from './router.ts';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'expected object');
  return value as Record<string, unknown>;
}
function only(body: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(body).some(k => !keys.includes(k))) throw new HttpError(400, 'unexpected field');
}
function types(value: unknown): RestrictionType[] {
  if (!Array.isArray(value) || value.length > RESTRICTION_TYPES.length
      || value.some(t => !RESTRICTION_TYPES.includes(t)) || new Set(value).size !== value.length) {
    throw new HttpError(400, 'invalid restriction types');
  }
  return value as RestrictionType[];
}

// A frame of at most 32 KiB is 44 KiB in base64url; the rest of a request is a few hundred bytes.
const MAX_EVENT_BODY_BYTES = 64 * 1024;

/**
 * FR-25, NFR-23: bind identity to the authenticated caller and accept control fields only, except that
 * a PERMIT_REQUEST carries the structured summary and may carry one frame (patent 728, invariant 4).
 * Whether a frame is allowed for this package is checked against stored data in `sourceEvent`.
 */
export function parseSourceEvent(value: unknown, actor: string): SourceEvent {
  const b = object(value);
  only(b, ['kind', 'at', 'viewerId', 'unmet', 'summary', 'frameJpeg']);
  if (b.viewerId !== actor) throw new HttpError(403, 'viewerId must match caller');
  if (!Number.isSafeInteger(b.at) || (b.at as number) < 0) throw new HttpError(400, 'invalid timestamp');
  const at = b.at as number;
  const situation = Object.hasOwn(b, 'summary') || Object.hasOwn(b, 'frameJpeg');
  if (b.kind === 'DISPLAYED') {
    if (b.unmet !== undefined || situation) throw new HttpError(400, 'unexpected field');
    return { kind: b.kind, at, viewerId: actor };
  }
  if (b.kind === 'PERMIT_REQUEST') {
    const summary = parseSaSummary(b.summary);
    if (!summary) throw new HttpError(400, 'a permit request needs a valid summary');
    const event: SourceEvent = { kind: b.kind, at, viewerId: actor, unmet: types(b.unmet), summary };
    if (Object.hasOwn(b, 'frameJpeg')) {
      if (!isFrameJpeg(b.frameJpeg)) throw new HttpError(400, 'unexpected frame: not a small JPEG');
      event.frameJpeg = b.frameJpeg;
    }
    return event;
  }
  if (b.kind !== 'REFUSED' && b.kind !== 'CONCEALED') throw new HttpError(400, 'invalid kind');
  if (situation) throw new HttpError(400, 'unexpected field');
  return { kind: b.kind, at, viewerId: actor, unmet: types(b.unmet) };
}

/** The set this recipient is held to now: the package's own with the sender's permit applied, or null if unreadable. */
function recipientSet(db: DatabaseSync, packageId: string, recipientId: string): RestrictionSet | null {
  const row = db.prepare(`SELECT p.restrictions_json, r.permit_json FROM packages p
    JOIN package_recipients r ON r.package_id = p.id AND r.recipient_id = ? WHERE p.id = ?`).get(recipientId, packageId) as
    { restrictions_json: string; permit_json: string | null } | undefined;
  if (!row) return null;
  try {
    const original = parseRestrictionSet(JSON.parse(row.restrictions_json));
    return effectiveRestrictions(original, row.permit_json === null ? null : JSON.parse(row.permit_json) as PermitResponse);
  } catch {
    return null;
  }
}

export const sourceEvent: Handler = async ({ req, res, db, push, params, accountId }) => {
  const event = parseSourceEvent(await readJson(req, MAX_EVENT_BODY_BYTES), accountId ?? '');
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT sender_id, revoked_at FROM packages WHERE id = ?').get(id);
  if (!pkg) throw new HttpError(404, 'unknown package');
  if (!db.prepare('SELECT 1 FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, accountId)) throw new HttpError(403, 'not a recipient');
  if (pkg.revoked_at !== null) throw new HttpError(409, 'package revoked');
  // A frame is the one thing a request may carry beyond control fields, and only where RECORD_SA is in force.
  if (event.kind === 'PERMIT_REQUEST' && event.frameJpeg !== undefined) {
    const set = recipientSet(db, id, accountId ?? '');
    if (!set || !hasRestriction(set, 'RECORD_SA')) throw new HttpError(400, 'a frame is not allowed without RECORD_SA');
  }
  // The audit row is control information; the summary and the frame exist only in the live push.
  const { kind, at, viewerId } = event;
  writeAudit(db, id, accountId ?? '', kind, { kind, at, viewerId, ...(event.kind === 'DISPLAYED' ? {} : { unmet: event.unmet }) });
  const delivered = push.pushTo(String(pkg.sender_id), { channel: 'source', packageId: id, event });
  json(res, 202, { delivered });
};

/** REMOVE grants permission by removing restrictions; REPLACE updates; DENY keeps concealment. */
export const respondPermit: Handler = async ({ req, res, db, push, params, accountId }) => {
  const b = object(await readJson(req, 16384));
  only(b, ['viewerId', 'decision', 'remove', 'restrictions']);
  if (typeof b.viewerId !== 'string') throw new HttpError(400, 'viewerId required');
  let permit: PermitResponse;
  if (b.decision === 'DENY' && b.remove === undefined && b.restrictions === undefined) permit = { decision: 'DENY' };
  else if (b.decision === 'REMOVE' && b.restrictions === undefined) permit = { decision: 'REMOVE', remove: types(b.remove) };
  else if (b.decision === 'REPLACE' && b.remove === undefined) {
    try { permit = { decision: 'REPLACE', restrictions: parseRestrictionSet(b.restrictions) }; }
    catch { throw new HttpError(400, 'invalid restrictions'); }
  } else throw new HttpError(400, 'invalid permit');
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT sender_id, revoked_at FROM packages WHERE id = ?').get(id);
  if (!pkg) throw new HttpError(404, 'unknown package');
  if (pkg.sender_id !== accountId) throw new HttpError(403, 'sender only');
  if (pkg.revoked_at !== null) throw new HttpError(409, 'package revoked');
  if (!db.prepare('SELECT 1 FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, b.viewerId)) throw new HttpError(403, 'not a recipient');
  writeAudit(db, id, accountId ?? '', 'PERMIT_RESPONSE', { viewerId: b.viewerId, ...permit });
  // WBS 12.4: keep it for this recipient's next fetch, in case their device is offline right now.
  const seq = recordPermit(db, id, b.viewerId, permit);
  if (seq === null) throw new HttpError(403, 'not a recipient');
  json(res, 202, { delivered: push.pushTo(b.viewerId, { channel: 'recipient', packageId: id, permit, seq }) });
};

/** FR-15: releases only the caller's wrapped key; the server never unwraps or evaluates. */
export const requestKey: Handler = ({ res, db, params, accountId }) => {
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(id);
  const recipient = db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, accountId);
  const reason = !pkg ? 'UNKNOWN_PACKAGE' : !recipient ? 'NOT_RECIPIENT' : pkg.revoked_at !== null ? 'REVOKED' : null;
  // A package that does not exist has no sender to tell and no one to answer to, so it leaves no row.
  if (pkg) writeAudit(db, id, accountId ?? '', reason ? 'KEY_REFUSED' : 'KEY_RELEASED', reason ? { reason } : {});
  if (reason) return json(res, 403, { refused: true, reason });
  json(res, 200, { wrappedKey: recipient!.wrapped_key });
};
