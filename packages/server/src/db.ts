import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Anchored to this file, so `npm run dev`, `npm run demo` and the tests agree on one database whatever the cwd.
export const DEFAULT_DB_PATH = resolve(import.meta.dirname, '../data/guarded-view.sqlite');

/**
 * One SQLite file, opened synchronously with Node's built-in driver. Tables are created on start so
 * a new team can run from source with no migration tooling (NFR-15). Content is stored only as
 * ciphertext (NFR-11); wrapped keys are released one entry at a time by the broker (FR-15).
 */
export function openDatabase(path = DEFAULT_DB_PATH): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS identities (
      id            TEXT PRIMARY KEY,
      signing_jwk   TEXT NOT NULL,
      wrapping_jwk  TEXT NOT NULL,
      created_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id          TEXT NOT NULL,
      nonce       TEXT PRIMARY KEY,
      expires_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token       TEXT PRIMARY KEY,
      id          TEXT NOT NULL REFERENCES identities(id),
      expires_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS packages (
      id                 TEXT PRIMARY KEY,
      sender_id          TEXT NOT NULL REFERENCES identities(id),
      created_at         INTEGER NOT NULL,
      content_type       TEXT NOT NULL,
      title              TEXT NOT NULL,
      restrictions_json  TEXT NOT NULL,
      restriction_digest TEXT NOT NULL,
      iv                 TEXT NOT NULL,
      ciphertext         TEXT NOT NULL,
      revoked_at         INTEGER
    );

    CREATE TABLE IF NOT EXISTS package_recipients (
      package_id   TEXT NOT NULL REFERENCES packages(id),
      recipient_id TEXT NOT NULL,
      wrapped_key  TEXT NOT NULL,
      viewer_total INTEGER NOT NULL DEFAULT 0,
      permit_json  TEXT,
      permit_seq   INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (package_id, recipient_id)
    );

    -- FR-17, NFR-12: every key release request and viewer state change. Pruned at 90 days (NFR-25).
    CREATE TABLE IF NOT EXISTS audit (
      seq         INTEGER PRIMARY KEY AUTOINCREMENT,
      at          INTEGER NOT NULL,
      package_id  TEXT NOT NULL,
      actor_id    TEXT NOT NULL,
      kind        TEXT NOT NULL,
      detail_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
  `);
  ensureViewerTotal(db);
  ensurePermitColumn(db);
  ensurePermitSeqColumn(db);
  // The inbox looks packages up by recipient, which the primary key (package first) cannot serve.
  db.exec('CREATE INDEX IF NOT EXISTS package_recipients_recipient ON package_recipients(recipient_id)');
  return db;
}

/**
 * `viewer_total` is the recipient's running viewer total (patent (2), BLUEPRINT.md Stage 7). A database
 * file created before WBS 12.3 has the table without it, and CREATE TABLE IF NOT EXISTS does not add
 * columns, so add it here once. Existing rows start at 0, which is "not viewed yet".
 */
export function ensureViewerTotal(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(package_recipients)').all() as unknown as { name: string }[];
  if (!columns.some((c) => c.name === 'viewer_total')) {
    db.exec('ALTER TABLE package_recipients ADD COLUMN viewer_total INTEGER NOT NULL DEFAULT 0');
  }
}

/**
 * WBS 12.4: `permit_json` holds the permit in force for this recipient after the sender's answers (NULL
 * until they answer). Files made before it existed gain the column here, the same way as viewer_total.
 */
export function ensurePermitColumn(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(package_recipients)').all() as unknown as { name: string }[];
  if (!columns.some((c) => c.name === 'permit_json')) {
    db.exec('ALTER TABLE package_recipients ADD COLUMN permit_json TEXT');
  }
}

/**
 * `permit_seq` counts the answers folded into `permit_json` for this recipient, so a device can tell a
 * newer permit from an older one. A permit stored before the count existed is answer zero.
 */
export function ensurePermitSeqColumn(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(package_recipients)').all() as unknown as { name: string }[];
  if (!columns.some((c) => c.name === 'permit_seq')) {
    db.exec('ALTER TABLE package_recipients ADD COLUMN permit_seq INTEGER NOT NULL DEFAULT 0');
  }
}

export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** NFR-25: access decision records live no longer than 90 days. Called on start and hourly. */
export function pruneAudit(db: DatabaseSync, now = Date.now()): number {
  const result = db.prepare('DELETE FROM audit WHERE at < ?').run(now - RETENTION_MS);
  return Number(result.changes);
}
