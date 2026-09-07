import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RETENTION_MS, openDatabase, pruneAudit } from './db.ts';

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
