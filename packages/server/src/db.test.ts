import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RETENTION_MS, ensurePermitColumn, ensureViewerTotal, openDatabase, pruneAudit } from './db.ts';

test('schema creates and audit pruning honours the 90-day retention (NFR-25)', () => {
  const db = openDatabase(':memory:');
  const now = Date.now();
  const insert = db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)');
  insert.run(now - RETENTION_MS - 1000, 'p1', 'brian', 'KEY_RELEASE', '{}');
  insert.run(now - 1000, 'p1', 'brian', 'KEY_RELEASE', '{}');

  const removed = pruneAudit(db, now);
  assert.equal(removed, 1);
  const rows = db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number };
  assert.equal(rows.n, 1);
});

test('a database file from before WBS 12.3 gains viewer_total without losing its rows', () => {
  // The package_recipients table as it was created before the column existed.
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE package_recipients (package_id TEXT NOT NULL, recipient_id TEXT NOT NULL, wrapped_key TEXT NOT NULL,
           PRIMARY KEY (package_id, recipient_id))`);
  db.prepare('INSERT INTO package_recipients (package_id, recipient_id, wrapped_key) VALUES (?, ?, ?)').run('p1', 'brian', 'key');

  ensureViewerTotal(db);
  ensureViewerTotal(db); // running it again must be harmless

  const row = db.prepare('SELECT wrapped_key, viewer_total FROM package_recipients').get() as { wrapped_key: string; viewer_total: number };
  assert.deepEqual({ ...row }, { wrapped_key: 'key', viewer_total: 0 });
});

test('WBS 12.4: a database file from before the update registry gains permit_json, empty, without losing its rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE package_recipients (package_id TEXT NOT NULL, recipient_id TEXT NOT NULL, wrapped_key TEXT NOT NULL,
           viewer_total INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (package_id, recipient_id))`);
  db.prepare('INSERT INTO package_recipients (package_id, recipient_id, wrapped_key) VALUES (?, ?, ?)').run('p1', 'brian', 'key');

  ensurePermitColumn(db);
  ensurePermitColumn(db); // running it again must be harmless

  const row = db.prepare('SELECT wrapped_key, permit_json FROM package_recipients').get() as { wrapped_key: string; permit_json: string | null };
  assert.deepEqual({ ...row }, { wrapped_key: 'key', permit_json: null });
});

test('opening an existing database file from before WBS 12.3 upgrades it in place', (t) => {
  // A real file, like the data/guarded-view.sqlite a developer already has from an earlier run.
  const file = join(tmpdir(), `guarded-view-test-${process.pid}-${Date.now()}.sqlite`);
  t.after(() => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
  });
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE package_recipients (package_id TEXT NOT NULL, recipient_id TEXT NOT NULL, wrapped_key TEXT NOT NULL,
            PRIMARY KEY (package_id, recipient_id))`);
  old.close();

  const db = openDatabase(file);
  const columns = db.prepare('PRAGMA table_info(package_recipients)').all().map((c) => c['name']);
  db.close();
  assert.ok(columns.includes('viewer_total'));
  assert.ok(columns.includes('permit_json'));
});
