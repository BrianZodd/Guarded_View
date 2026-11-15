import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { ProtectedPackage } from '@guarded-view/core';
import { AUDIT_COALESCE_MS, listAudit, listOpenRequests, writeAudit } from './audit.ts';
import { CHALLENGE_TTL_MS, issueChallenge } from './auth.ts';
import { DEFAULT_DB_PATH, openDatabase } from './db.ts';
import { MAX_LIVE_PACKAGES_PER_RECIPIENT, listInbox, revokePackage, storePackage } from './packages.ts';

/** Direct database tests: inbox summaries, the recipient cap, audit coalescing, open requests, challenges, the db path. */

function accounts(db: ReturnType<typeof openDatabase>, ...ids: string[]): void {
  for (const id of ids) db.prepare('INSERT INTO identities (id, signing_jwk, wrapping_jwk, created_at) VALUES (?, ?, ?, ?)').run(id, '{}', '{}', 1);
}

let n = 0;
function pkg(sender: string, recipients: string[], ciphertext = 'c'.repeat(40)): ProtectedPackage {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, senderId: sender, createdAt: n, contentType: 'text/plain', title: `T${n}`,
    restrictions: { version: 1, restrictions: [] }, restrictionDigest: 'd', iv: 'i'.repeat(16), ciphertext,
    recipients: Object.fromEntries(recipients.map((r) => [r, 'k'])),
  };
}

test('FR-15: the inbox is summaries only, so many 16 MiB packages cannot make it too big to answer', () => {
  const db = openDatabase(':memory:');
  accounts(db, 'amaurys', 'brian');
  const big = 'c'.repeat(16 * 1024 * 1024);
  for (let i = 0; i < 40; i++) assert.equal(storePackage(db, pkg('amaurys', ['brian'], big)), 'stored');
  const list = listInbox(db, 'brian');
  assert.equal(list.length, 40);
  const body = JSON.stringify(list);
  assert.ok(body.length < 100_000, `inbox body is ${body.length} bytes`);
  assert.equal(body.includes('ccccc'), false);
  assert.deepEqual(Object.keys(list[0]!).sort(), ['contentType', 'createdAt', 'id', 'restrictionDigest', 'restrictions', 'revoked', 'senderId', 'title']);
});

test('FR-12: a recipient holds a bounded number of live packages, and withdrawing one frees a place', () => {
  const db = openDatabase(':memory:');
  accounts(db, 'amaurys', 'brian', 'fergie');
  const first = pkg('amaurys', ['brian']);
  assert.equal(storePackage(db, first), 'stored');
  for (let i = 1; i < MAX_LIVE_PACKAGES_PER_RECIPIENT; i++) assert.equal(storePackage(db, pkg('amaurys', ['brian'])), 'stored');
  assert.deepEqual(storePackage(db, pkg('amaurys', ['brian', 'fergie'])), { fullRecipients: ['brian'] });
  // Refused whole: fergie got nothing from the refused package either.
  assert.equal(listInbox(db, 'fergie').length, 0);
  assert.equal(storePackage(db, pkg('amaurys', ['fergie'])), 'stored');
  revokePackage(db, first.id, 'amaurys');
  assert.equal(storePackage(db, pkg('amaurys', ['brian'])), 'stored');
});

test('FR-17: repeats of one action by one party share a row; a different party or a later minute gets its own', () => {
  const db = openDatabase(':memory:');
  accounts(db, 'amaurys', 'brian');
  storePackage(db, pkg('amaurys', ['brian']));
  const id = listInbox(db, 'amaurys')[0]!.id;
  for (let i = 0; i < 100; i++) writeAudit(db, id, 'brian', 'KEY_REFUSED', { reason: 'REVOKED' }, 1000 + i);
  writeAudit(db, id, 'fergie', 'KEY_REFUSED', { reason: 'NOT_RECIPIENT' }, 1100);
  assert.deepEqual(listAudit(db, 'amaurys').map((r) => [r.actorId, r.at]), [['brian', 1099], ['fergie', 1100]]);
  writeAudit(db, id, 'brian', 'KEY_REFUSED', { reason: 'REVOKED' }, 1099 + AUDIT_COALESCE_MS + 1);
  assert.equal(listAudit(db, 'amaurys').length, 3);
});

test('FR-25: open permit requests do not depend on the newest-500 audit window, and an answer or withdrawal closes them', () => {
  const db = openDatabase(':memory:');
  accounts(db, 'amaurys', 'brian', 'fergie');
  const a = pkg('amaurys', ['brian', 'fergie']);
  const b = pkg('amaurys', ['brian']);
  storePackage(db, a);
  storePackage(db, b);
  const t0 = Date.now();
  writeAudit(db, a.id, 'brian', 'PERMIT_REQUEST', { kind: 'PERMIT_REQUEST', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] }, t0);
  writeAudit(db, a.id, 'fergie', 'PERMIT_REQUEST', { kind: 'PERMIT_REQUEST', at: 6, viewerId: 'fergie', unmet: ['NUM_VIEWERS'] }, t0);
  writeAudit(db, b.id, 'brian', 'PERMIT_REQUEST', { kind: 'PERMIT_REQUEST', at: 7, viewerId: 'brian', unmet: ['NUM_VIEWERS'] }, t0);
  // 700 unrelated rows by distinct actors push the requests out of the 500-row read.
  for (let i = 0; i < 700; i++) writeAudit(db, a.id, `x${i}`, 'KEY_REFUSED', { reason: 'NOT_RECIPIENT' }, t0);
  assert.equal(listAudit(db, 'amaurys').some((r) => r.kind === 'PERMIT_REQUEST'), false, 'the window really hides them');
  assert.deepEqual(listOpenRequests(db, 'amaurys').map((r) => [r.packageId, r.viewerId, r.at]), [[a.id, 'brian', 5], [a.id, 'fergie', 6], [b.id, 'brian', 7]]);
  assert.deepEqual(listOpenRequests(db, 'brian'), [], 'only the sender reads them');

  writeAudit(db, a.id, 'amaurys', 'PERMIT_RESPONSE', { viewerId: 'brian', decision: 'DENY' }, t0 + 1);
  revokePackage(db, b.id, 'amaurys');
  assert.deepEqual(listOpenRequests(db, 'amaurys').map((r) => r.viewerId), ['fergie']);
  // A new request after the answer is open again, and is not merged into the one before it.
  writeAudit(db, a.id, 'brian', 'PERMIT_REQUEST', { kind: 'PERMIT_REQUEST', at: 9, viewerId: 'brian', unmet: ['NUM_VIEWERS'] }, t0 + 2);
  assert.deepEqual(listOpenRequests(db, 'amaurys').map((r) => [r.viewerId, r.at]), [['fergie', 6], ['brian', 9]]);
});

test('FR-14: a challenge for an unknown account is answered but never stored, and expired ones are dropped on issue', () => {
  const db = openDatabase(':memory:');
  accounts(db, 'amaurys');
  const count = () => Number((db.prepare('SELECT COUNT(*) AS n FROM challenges').get() as { n: number | bigint }).n);
  for (let i = 0; i < 50; i++) assert.equal(issueChallenge(db, `stranger${i}`).length, 43);
  assert.equal(count(), 0);
  issueChallenge(db, 'amaurys', 0);
  assert.equal(count(), 1);
  issueChallenge(db, 'amaurys', CHALLENGE_TTL_MS + 1);
  assert.equal(count(), 1, 'the first expired and was removed');
});

test('NFR-15: the database opens in the folder it is given, created if missing, and the default does not depend on the working directory', () => {
  assert.ok(isAbsolute(DEFAULT_DB_PATH));
  assert.match(DEFAULT_DB_PATH.replaceAll('\\', '/'), /packages\/server\/data\/guarded-view\.sqlite$/);
  const dir = mkdtempSync(join(tmpdir(), 'gv-db-'));
  try {
    const file = join(dir, 'nested', 'deeper', 'x.sqlite');
    openDatabase(file).close();
    assert.ok(existsSync(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
