import { RESTRICTION_TYPES, parseRestrictionSet, type SourceEvent, type RestrictionType, type PermitResponse } from '@guarded-view/core';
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

/** FR-25, NFR-23: reject sensor/content fields, and bind identity to the authenticated caller. */
export function parseSourceEvent(value: unknown, actor: string): SourceEvent {
  const b = object(value);
  only(b, ['kind', 'at', 'viewerId', 'unmet']);
  if (b.viewerId !== actor) throw new HttpError(403, 'viewerId must match caller');
  if (!Number.isSafeInteger(b.at) || (b.at as number) < 0) throw new HttpError(400, 'invalid timestamp');
  const at = b.at as number;
  if (b.kind === 'DISPLAYED') {
    if (b.unmet !== undefined) throw new HttpError(400, 'unexpected unmet');
    return { kind: b.kind, at, viewerId: actor };
  }
  if (b.kind !== 'REFUSED' && b.kind !== 'PERMIT_REQUEST' && b.kind !== 'CONCEALED') throw new HttpError(400, 'invalid kind');
  return { kind: b.kind, at, viewerId: actor, unmet: types(b.unmet) };
}

export const sourceEvent: Handler = async ({ req, res, db, push, params, accountId }) => {
  const event = parseSourceEvent(await readJson(req, 8192), accountId ?? '');
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT sender_id, revoked_at FROM packages WHERE id = ?').get(id);
  if (!pkg) throw new HttpError(404, 'unknown package');
  if (!db.prepare('SELECT 1 FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, accountId)) throw new HttpError(403, 'not a recipient');
  if (pkg.revoked_at !== null) throw new HttpError(409, 'package revoked');
  db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)')
    .run(Date.now(), id, accountId, event.kind, JSON.stringify(event));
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
  db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)')
    .run(Date.now(), id, accountId, 'PERMIT_RESPONSE', JSON.stringify({ viewerId: b.viewerId, ...permit }));
  // WBS 12.4: keep it for this recipient's next fetch, in case their device is offline right now.
  recordPermit(db, id, b.viewerId, permit);
  json(res, 202, { delivered: push.pushTo(b.viewerId, { channel: 'recipient', packageId: id, permit }) });
};

/** FR-15: releases only the caller's wrapped key; the server never unwraps or evaluates. */
export const requestKey: Handler = ({ res, db, params, accountId }) => {
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(id);
  const recipient = db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, accountId);
  const reason = !pkg ? 'UNKNOWN_PACKAGE' : !recipient ? 'NOT_RECIPIENT' : pkg.revoked_at !== null ? 'REVOKED' : null;
  db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)')
    .run(Date.now(), id, accountId, reason ? 'KEY_REFUSED' : 'KEY_RELEASED', JSON.stringify(reason ? { reason } : {}));
  if (reason) return json(res, 403, { refused: true, reason });
  json(res, 200, { wrappedKey: recipient!.wrapped_key });
};
