import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';

/**
 * One SQLite file, opened synchronously with Node's built-in driver. Tables are created on start so
 * a new team can run from source with no migration tooling (NFR-15). Content is stored only as
 * ciphertext (NFR-11); wrapped keys are released one entry at a time by the broker (FR-15).
 */
export function openDatabase(path = 'data/guarded-view.sqlite'): DatabaseSync {
  if (path !== ':memory:') mkdirSync('data', { recursive: true });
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
  return db;
}

export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** NFR-25: access decision records live no longer than 90 days. Called on start and hourly. */
export function pruneAudit(db: DatabaseSync, now = Date.now()): number {
  const result = db.prepare('DELETE FROM audit WHERE at < ?').run(now - RETENTION_MS);
  return Number(result.changes);
}
