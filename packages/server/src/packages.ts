import type { DatabaseSync } from 'node:sqlite';
import {
  RestrictionValidationError, composePermit, parseRestrictionSet, restrictionDigest,
  type PackageSummary, type PackageView, type PermitResponse, type ProtectedPackage, type RestrictionSet,
} from '@guarded-view/core';
import { writeAudit } from './audit.ts';
import { HttpError, json, readJson, type Handler } from './router.ts';

/**
 * The package store: WBS 12.2 (encrypted content), 12.3 (restriction and delivery records) and the
 * revocation half of 12.4. The server stores and routes, it never decides (invariant 6): ciphertext
 * is kept exactly as received until the sender withdraws it, and no content key ever reaches this
 * code, so there is nothing here that could decrypt a package (FR-08, NFR-11).
 */

// A 10 MB photo is about 14 MB once encrypted and base64url-encoded, plus the wrapped keys.
export const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;
// Live (not withdrawn) packages one account may hold at once: with 16 MiB per package this bounds the
// disk a stranger can pin per recipient. Withdrawing erases the ciphertext and wrapped keys, so a
// withdrawn package keeps only its metadata and audit trail (security review, WBS 15.6).
export const MAX_LIVE_PACKAGES_PER_RECIPIENT = 64;
// Matches the composer's title limit (packages/web/src/ui/ContentStep.tsx).
const MAX_TITLE_LENGTH = 100;
// Package ids are UUID version 4, generated on the sender's device (envelope.ts).
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Unpadded base64url, the encoding of every binary field in a ProtectedPackage.
const BASE64URL = /^[A-Za-z0-9_-]+$/;
// A MIME type such as image/jpeg or text/plain.
const MIME_TYPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
// Types a browser can run script from if the decrypted object URL is opened directly (SVG, HTML, XML,
// JavaScript). The client only sends photos; this stops a scripted sender (security review, WBS 15.6).
const ACTIVE_CONTENT = /(svg|html|xml|javascript|ecmascript)/i;
// AES-GCM uses a 12-byte nonce (16 characters encoded) and appends a 16-byte tag, so no ciphertext
// is shorter than 16 bytes (22 characters encoded).
const IV_CHARS = 16;
const MIN_CIPHERTEXT_CHARS = 22;

/** True for a plain JSON object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Shorthand for "the upload is malformed". */
function bad(message: string): HttpError {
  return new HttpError(400, message);
}

/**
 * Validates an uploaded package field by field. The restrictions go through the shared validator and
 * their digest is recomputed here, so what the server stores is exactly the set the sender bound
 * into the ciphertext (FR-09); a tampered set fails before anything is written.
 */
export async function parsePackage(body: unknown): Promise<ProtectedPackage> {
  if (!isRecord(body)) throw bad('expected a JSON object');
  const { id, senderId, createdAt, contentType, title, iv, ciphertext, recipients } = body;

  if (typeof id !== 'string' || !UUID_V4.test(id)) throw bad('id must be a UUID v4');
  if (typeof senderId !== 'string' || senderId === '') throw bad('senderId is required');
  if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt <= 0) throw bad('createdAt must be a timestamp in milliseconds');
  if (typeof contentType !== 'string' || contentType.length > 100 || !MIME_TYPE.test(contentType)) throw bad('contentType must be a MIME type');
  if (ACTIVE_CONTENT.test(contentType)) throw bad('contentType must not be a type that can carry script');
  if (typeof title !== 'string' || title.trim() === '' || title.length > MAX_TITLE_LENGTH) throw bad('title must be 1 to 100 characters');

  // The same validator the sender and the recipient run; its message says which field is wrong.
  let restrictions: RestrictionSet;
  try {
    restrictions = parseRestrictionSet(body['restrictions']);
  } catch (err) {
    if (err instanceof RestrictionValidationError) throw bad(err.message);
    throw err;
  }
  // The digest must be the one this exact set produces, or the set was changed after sealing.
  if (body['restrictionDigest'] !== await restrictionDigest(restrictions)) throw bad('restrictions do not match restrictionDigest');

  // The nonce is 12 bytes, which is always exactly 16 base64url characters.
  if (typeof iv !== 'string' || iv.length !== IV_CHARS || !BASE64URL.test(iv)) throw bad('iv must be 12 bytes of base64url');
  // The ciphertext is checked for shape only; it is opaque to the server and stored untouched.
  if (typeof ciphertext !== 'string' || ciphertext.length < MIN_CIPHERTEXT_CHARS || !BASE64URL.test(ciphertext)) {
    throw bad('ciphertext must be base64url');
  }

  // One wrapped key per recipient, keyed by account id.
  if (!isRecord(recipients)) throw bad('recipients must be an object of account id to wrapped key');
  const entries = Object.entries(recipients);
  if (entries.length === 0 || entries.length > 100) throw bad('recipients must name 1 to 100 accounts');
  const wrapped: Record<string, string> = {};
  for (const [recipientId, key] of entries) {
    if (recipientId === '' || typeof key !== 'string' || key.length > 1024 || !BASE64URL.test(key)) {
      throw bad(`recipients.${recipientId} must be a base64url wrapped key`);
    }
    wrapped[recipientId] = key;
  }

  return { id, senderId, createdAt, contentType, title, restrictions, restrictionDigest: body['restrictionDigest'] as string, iv, ciphertext, recipients: wrapped };
}

export type StoreResult = 'stored' | 'duplicate' | { unknownRecipients: string[] } | { fullRecipients: string[] };

/**
 * Writes the package row and one row per recipient as a single transaction, so a failure part-way
 * leaves nothing behind. Every recipient must be a registered account (FR-12).
 */
export function storePackage(db: DatabaseSync, pkg: ProtectedPackage): StoreResult {
  // A package id can be used once.
  if (db.prepare('SELECT 1 FROM packages WHERE id = ?').get(pkg.id)) return 'duplicate';
  // Refuse names that are not accounts instead of storing a key nobody can ever ask for.
  const known = db.prepare('SELECT 1 FROM identities WHERE id = ?');
  const unknownRecipients = Object.keys(pkg.recipients).filter((id) => !known.get(id));
  if (unknownRecipients.length > 0) return { unknownRecipients };
  // Refuse, naming them, any recipient already holding the maximum of live packages.
  const held = db.prepare(`SELECT COUNT(*) AS n FROM package_recipients r JOIN packages p ON p.id = r.package_id
                           WHERE r.recipient_id = ? AND p.revoked_at IS NULL`);
  const fullRecipients = Object.keys(pkg.recipients).filter((id) => Number((held.get(id) as { n: number | bigint }).n) >= MAX_LIVE_PACKAGES_PER_RECIPIENT);
  if (fullRecipients.length > 0) return { fullRecipients };

  db.exec('BEGIN');
  try {
    // WBS 12.2: the ciphertext and nonce, exactly as the sender produced them.
    // WBS 12.3: the restriction set and its digest, bound to that content by the package id.
    db.prepare(`INSERT INTO packages (id, sender_id, created_at, content_type, title, restrictions_json, restriction_digest, iv, ciphertext)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(pkg.id, pkg.senderId, pkg.createdAt, pkg.contentType, pkg.title, JSON.stringify(pkg.restrictions), pkg.restrictionDigest, pkg.iv, pkg.ciphertext);
    // WBS 12.3: the delivery records, one wrapped key per named recipient.
    const insertRecipient = db.prepare('INSERT INTO package_recipients (package_id, recipient_id, wrapped_key) VALUES (?, ?, ?)');
    for (const [recipientId, wrappedKey] of Object.entries(pkg.recipients)) insertRecipient.run(pkg.id, recipientId, wrappedKey);
    db.exec('COMMIT');
    return 'stored';
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** A `packages` row joined with the asking account's delivery record, if it has one. */
interface PackageRow {
  id: string;
  sender_id: string;
  created_at: number;
  content_type: string;
  title: string;
  restrictions_json: string;
  restriction_digest: string;
  iv: string;
  ciphertext: string;
  revoked_at: number | null;
  /** null when the asking account is not a recipient. */
  viewer_total: number | null;
  /** The permit in force after the sender's answers to this account; null if none (or not a recipient). */
  permit_json: string | null;
  permit_seq: number | null;
}

// The package, plus the asker's own running viewer total (patent (2)) when they are a recipient.
const SELECT_FOR_ACCOUNT = `
  SELECT p.id, p.sender_id, p.created_at, p.content_type, p.title, p.restrictions_json, p.restriction_digest,
         p.iv, p.ciphertext, p.revoked_at, r.viewer_total, r.permit_json, r.permit_seq
  FROM packages p
  LEFT JOIN package_recipients r ON r.package_id = p.id AND r.recipient_id = ?`;

/** Turns a row into what a reader may see: everything except the wrapped keys, which this never selects. */
function toView(row: PackageRow): PackageView {
  const view: PackageView = {
    id: row.id,
    senderId: row.sender_id,
    createdAt: row.created_at,
    contentType: row.content_type,
    title: row.title,
    restrictions: JSON.parse(row.restrictions_json) as RestrictionSet,
    restrictionDigest: row.restriction_digest,
    iv: row.iv,
    ciphertext: row.ciphertext,
    revoked: row.revoked_at !== null,
    viewerTotal: row.viewer_total ?? 0,
  };
  // Only the asking account's own delivery row is joined, so no one ever sees another reader's answer.
  if (row.permit_json !== null) {
    view.permit = JSON.parse(row.permit_json) as PermitResponse;
    view.permitSeq = Number(row.permit_seq ?? 0);
  }
  return view;
}

/** One package for one account. Only its sender and its named recipients may read it (FR-15). */
export function viewPackage(db: DatabaseSync, packageId: string, accountId: string): PackageView | 'not_found' | 'forbidden' {
  const row = db.prepare(`${SELECT_FOR_ACCOUNT} WHERE p.id = ?`).get(accountId, packageId) as PackageRow | undefined;
  if (!row) return 'not_found';
  // A recipient has a delivery record (viewer_total is not null); the sender is named on the package.
  if (row.sender_id !== accountId && row.viewer_total === null) return 'forbidden';
  return toView(row);
}

/** One inbox line without the ciphertext, nonce or any key; the SQL never selects them. */
interface SummaryRow {
  id: string;
  sender_id: string;
  created_at: number;
  content_type: string;
  title: string;
  restrictions_json: string;
  restriction_digest: string;
  revoked_at: number | null;
}

/** Everything sent to this account and everything it sent, newest upload first, as summaries (FR-15). */
export function listInbox(db: DatabaseSync, accountId: string): PackageSummary[] {
  // Ordered by insertion (rowid), not by the sender's clock, which the server does not trust.
  const rows = db.prepare(`
    SELECT p.id, p.sender_id, p.created_at, p.content_type, p.title, p.restrictions_json, p.restriction_digest, p.revoked_at
    FROM packages p
    WHERE p.sender_id = ? OR EXISTS (SELECT 1 FROM package_recipients r WHERE r.package_id = p.id AND r.recipient_id = ?)
    ORDER BY p.rowid DESC`).all(accountId, accountId) as unknown as SummaryRow[];
  return rows.map((row) => ({
    id: row.id,
    senderId: row.sender_id,
    createdAt: row.created_at,
    contentType: row.content_type,
    title: row.title,
    restrictions: JSON.parse(row.restrictions_json) as RestrictionSet,
    restrictionDigest: row.restriction_digest,
    revoked: row.revoked_at !== null,
  }));
}

/**
 * WBS 12.4, FR-24: the sender withdraws a delivered package. Records the time once, writes the audit
 * row, and returns the recipients to notify; a second revoke changes nothing and notifies nobody.
 */
export function revokePackage(
  db: DatabaseSync, packageId: string, accountId: string, now = Date.now(),
): { notify: string[] } | 'not_found' | 'forbidden' {
  const row = db.prepare('SELECT sender_id, revoked_at FROM packages WHERE id = ?').get(packageId) as { sender_id: string; revoked_at: number | null } | undefined;
  if (!row) return 'not_found';
  // Only the account that sent it may take it back.
  if (row.sender_id !== accountId) return 'forbidden';
  if (row.revoked_at !== null) return { notify: [] };

  db.exec('BEGIN');
  try {
    // Withdrawn means unreadable for good: erase the ciphertext and every wrapped key, keeping only the
    // metadata the inbox and audit log need (security review, WBS 15.6). Nothing can bring it back.
    db.prepare("UPDATE packages SET revoked_at = ?, ciphertext = '' WHERE id = ?").run(now, packageId);
    db.prepare("UPDATE package_recipients SET wrapped_key = '' WHERE package_id = ?").run(packageId);
    // FR-17, NFR-12: the revocation goes in the same audit log as key releases.
    writeAudit(db, packageId, accountId, 'REVOKED', {}, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const recipients = db.prepare('SELECT recipient_id FROM package_recipients WHERE package_id = ?').all(packageId) as { recipient_id: string }[];
  return { notify: recipients.map((r) => r.recipient_id) };
}

/**
 * WBS 12.4, the update half: fold the sender's answer into the permit in force for one recipient and
 * count it, so the permit reaches that recipient on their next fetch even if they were offline when it
 * was pushed. `composePermit` is the function the device applies to a pushed answer. The server stores
 * the permit; it never applies or evaluates it (invariant 6). Returns the answer's number, or null
 * when the account is not a recipient.
 */
export function recordPermit(db: DatabaseSync, packageId: string, recipientId: string, permit: PermitResponse): number | null {
  const row = db.prepare('SELECT permit_json, permit_seq FROM package_recipients WHERE package_id = ? AND recipient_id = ?')
    .get(packageId, recipientId) as { permit_json: string | null; permit_seq: number } | undefined;
  if (!row) return null;
  const held = row.permit_json === null ? null : JSON.parse(row.permit_json) as PermitResponse;
  const seq = Number(row.permit_seq) + 1;
  db.prepare('UPDATE package_recipients SET permit_json = ?, permit_seq = ? WHERE package_id = ? AND recipient_id = ?')
    .run(JSON.stringify(composePermit(held, permit)), seq, packageId, recipientId);
  return seq;
}

/** POST /api/packages (token): 201 { id }, 409 for a reused id, 400 for anything malformed, 403 for someone else's name, 429 for a full inbox. */
export const upload: Handler = async ({ req, res, db, push, accountId }) => {
  const pkg = await parsePackage(await readJson(req, MAX_PACKAGE_BYTES));
  // The sender written in the package must be the account that logged in.
  if (pkg.senderId !== accountId) throw new HttpError(403, 'senderId must be the logged-in account');
  const result = storePackage(db, pkg);
  if (result === 'duplicate') return json(res, 409, { error: 'a package with this id already exists' });
  if (typeof result === 'object' && 'fullRecipients' in result) return json(res, 429, { error: 'recipient inbox full', full: result.fullRecipients });
  if (result !== 'stored') return json(res, 400, { error: 'unknown recipients', unknown: result.unknownRecipients });
  // Control information only: the id. A device that hears it re-reads its inbox like any other client.
  for (const recipientId of Object.keys(pkg.recipients)) push.pushTo(recipientId, { channel: 'recipient', packageId: pkg.id, arrived: true });
  json(res, 201, { id: pkg.id });
};

/** GET /api/inbox (token): summaries only; the package itself is GET /api/packages/:id. */
export const inbox: Handler = ({ res, db, accountId }) => {
  json(res, 200, { packages: listInbox(db, accountId ?? '') });
};

/** GET /api/packages/:id (token): the package for its sender or a recipient, 403 for anyone else, 404 if unknown. */
export const getPackage: Handler = ({ res, db, params, accountId }) => {
  const view = viewPackage(db, params['id'] ?? '', accountId ?? '');
  if (view === 'not_found') throw new HttpError(404, 'no such package');
  if (view === 'forbidden') throw new HttpError(403, 'this package was not sent to you');
  json(res, 200, view);
};

/** POST /api/packages/:id/revoke (token, sender only): 204, and each recipient's open devices are told. */
export const revoke: Handler = ({ res, db, push, params, accountId }) => {
  const packageId = params['id'] ?? '';
  const result = revokePackage(db, packageId, accountId ?? '');
  if (result === 'not_found') throw new HttpError(404, 'no such package');
  if (result === 'forbidden') throw new HttpError(403, 'only the sender can revoke a package');
  // Devices that are offline learn on their next fetch, from the `revoked` flag on the package.
  for (const recipientId of result.notify) push.pushTo(recipientId, { channel: 'recipient', packageId, revoked: true });
  res.writeHead(204, { 'cache-control': 'no-store' });
  res.end();
};

/**
 * Patent (2): stores the recipient's running viewer total as max(old, new), so a replayed or stale
 * report never lowers it, and returns the stored value. A rise is audited (FR-17); the server never
 * compares the total with the restriction (invariant 6).
 */
export function recordViewerTotal(db: DatabaseSync, packageId: string, recipientId: string, total: number, now = Date.now()): number {
  const before = db.prepare('SELECT viewer_total FROM package_recipients WHERE package_id = ? AND recipient_id = ?')
    .get(packageId, recipientId) as { viewer_total: number };
  const stored = Math.max(before.viewer_total, total);
  if (stored === before.viewer_total) return stored;
  db.prepare('UPDATE package_recipients SET viewer_total = MAX(viewer_total, ?) WHERE package_id = ? AND recipient_id = ?')
    .run(total, packageId, recipientId);
  writeAudit(db, packageId, recipientId, 'VIEWERS', { total: stored }, now);
  return stored;
}

/** POST /api/packages/:id/viewers (token, named recipient only): 200 { total }, 409 once withdrawn. */
export const reportViewers: Handler = async ({ req, res, db, params, accountId }) => {
  const body = await readJson(req, 1024);
  if (!isRecord(body) || Object.keys(body).length !== 1 || !Number.isSafeInteger(body['total']) || (body['total'] as number) < 0) {
    throw bad('total must be a non-negative whole number');
  }
  const id = params['id'] ?? '';
  const pkg = db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(id) as { revoked_at: number | null } | undefined;
  if (!pkg) throw new HttpError(404, 'no such package');
  if (!db.prepare('SELECT 1 FROM package_recipients WHERE package_id = ? AND recipient_id = ?').get(id, accountId)) throw new HttpError(403, 'not a recipient');
  if (pkg.revoked_at !== null) throw new HttpError(409, 'package revoked');
  json(res, 200, { total: recordViewerTotal(db, id, accountId ?? '', body['total'] as number) });
};
