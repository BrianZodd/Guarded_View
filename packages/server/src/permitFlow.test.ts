import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import {
  MAX_FRAME_BYTES, applyAnswer, effectiveRestrictions, toBase64Url,
  type PackageView, type PermitInForce, type PermitResponse, type PushMessage, type RestrictionSet, type SaSummary,
} from '@guarded-view/core';
import { DatabaseSync } from 'node:sqlite';
import { ensurePermitSeqColumn, openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';
import { viewPackage } from './packages.ts';

/**
 * Permit answers compose and are numbered (patent 734-750, FR-25); a permit request carries the
 * summary, and one frame only under RECORD_SA, none of it kept (patent 728, invariant 4, NFR-23).
 */

const ORIGINAL: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 3 }] };
const TIGHT: RestrictionSet = {
  version: 1,
  restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 500 }, { type: 'NO_EXT_RECORDING' }],
};
const WITH_SA: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'RECORD_SA' }] };
const SUMMARY: SaSummary = { at: 5, faceCount: 2, topScore: 0.9 };
const jpeg = (bytes: number): string => toBase64Url(Uint8Array.from({ length: bytes }, (_, i) => (i === 0 ? 0xff : i === 1 ? 0xd8 : i === 2 ? 0xff : i % 251)));

async function start(t: TestContext, restrictions: RestrictionSet) {
  const db = openDatabase(':memory:');
  for (const id of ['sender', 'viewer', 'other']) {
    db.prepare('INSERT INTO identities VALUES (?, ?, ?, ?)').run(id, '{}', '{}', Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(id, id, Date.now() + 60000);
  }
  db.prepare(`INSERT INTO packages (id,sender_id,created_at,content_type,title,restrictions_json,restriction_digest,iv,ciphertext)
    VALUES ('p1','sender',0,'image/png','test',?,'digest','iv','ciphertext')`).run(JSON.stringify(restrictions));
  db.prepare('INSERT INTO package_recipients (package_id,recipient_id,wrapped_key) VALUES (?,?,?)').run('p1', 'viewer', 'wrapped');
  const { server, push } = createGateway(db);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  t.after(() => { push.close(); server.closeAllConnections(); server.close(); db.close(); });
  const post = (path: string, token: string, body: unknown) => fetch(`http://127.0.0.1:${port}/api/packages/${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const listen = async (token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const queue: PushMessage[] = [];
    const waiting: Array<(m: PushMessage) => void> = [];
    let greeted = false;
    ws.on('message', (bytes) => {
      if (!greeted) { greeted = true; return; }
      const m = JSON.parse(bytes.toString()) as PushMessage;
      const w = waiting.shift();
      if (w) w(m); else queue.push(m);
    });
    await new Promise<void>((resolve) => ws.once('message', () => resolve()));
    t.after(() => ws.close());
    return { next: () => { const m = queue.shift(); return m ? Promise.resolve(m) : new Promise<PushMessage>((r) => waiting.push(r)); } };
  };
  const stored = () => viewPackage(db, 'p1', 'viewer') as PackageView;
  return { db, post, listen, stored };
}

const answer = (post: Awaited<ReturnType<typeof start>>['post'], permit: PermitResponse) => post('p1/permit', 'sender', { viewerId: 'viewer', ...permit });

test('FR-25, patent 750: a later answer builds on the earlier ones, and the stored permit is what the device composes from the pushes', { timeout: 15000 }, async (t) => {
  const { post, listen, stored } = await start(t, ORIGINAL);
  const viewer = await listen('viewer');
  let device: PermitInForce = { permit: null, seq: 0 };
  // Original {NUM_VIEWERS max 3}; the sender tightens, then removes one rule; then denies; then removes more.
  const answers: PermitResponse[] = [
    { decision: 'REPLACE', restrictions: TIGHT },
    { decision: 'REMOVE', remove: ['NO_EXT_RECORDING'] },
    { decision: 'DENY' },
    { decision: 'REMOVE', remove: ['NUM_VIEWERS'] },
    { decision: 'REMOVE', remove: ['ALLOWED_LOCATION'] },
  ];
  for (const [i, permit] of answers.entries()) {
    assert.equal((await answer(post, permit)).status, 202);
    const push = await viewer.next();
    assert.deepEqual(push, { channel: 'recipient', packageId: 'p1', permit, seq: i + 1 });
    if (push.channel !== 'recipient' || !('permit' in push)) throw new Error('not a permit push');
    const outcome = applyAnswer(device, push.permit, push.seq);
    if (outcome.kind !== 'applied') throw new Error(outcome.kind);
    device = outcome.inForce;
    // A re-read after any answer equals what the live path produced.
    assert.deepEqual(stored().permit, device.permit, `answer ${i + 1}`);
    assert.equal(stored().permitSeq, device.seq);
  }
  // REPLACE, REMOVE, DENY (which keeps the replacement), REMOVE, REMOVE leaves an empty replacement: it allows.
  assert.deepEqual(effectiveRestrictions(ORIGINAL, stored().permit ?? null).restrictions, []);
});

test('FR-25: REPLACE then DENY keeps the replacement on a reopen; REMOVE [A] then REMOVE [B] keeps both; DENY after a REMOVE withdraws it', async (t) => {
  const { post, stored } = await start(t, ORIGINAL);
  await answer(post, { decision: 'REPLACE', restrictions: TIGHT });
  await answer(post, { decision: 'DENY' });
  assert.deepEqual(stored().permit, { decision: 'REPLACE', restrictions: TIGHT });

  await answer(post, { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  await answer(post, { decision: 'REPLACE', restrictions: ORIGINAL });
  await answer(post, { decision: 'REMOVE', remove: ['MAX_VIEWERS'] });
  await answer(post, { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  assert.deepEqual(effectiveRestrictions(ORIGINAL, stored().permit ?? null).restrictions, []);

  const second = await start(t, ORIGINAL);
  await answer(second.post, { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  await answer(second.post, { decision: 'REMOVE', remove: ['NO_EXT_DISPLAY'] });
  assert.deepEqual(second.stored().permit, { decision: 'REMOVE', remove: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] });
  await answer(second.post, { decision: 'DENY' });
  assert.deepEqual(second.stored().permit, { decision: 'DENY' });
  assert.equal(second.stored().permitSeq, 3);
});

test('FR-25: the stored permit and its count reach only the recipient they are for, and a refused answer changes neither', async (t) => {
  const { post, stored, db } = await start(t, ORIGINAL);
  await answer(post, { decision: 'DENY' });
  assert.equal((await post('p1/permit', 'other', { viewerId: 'viewer', decision: 'REMOVE', remove: ['NUM_VIEWERS'] })).status, 403);
  assert.equal((await post('p1/permit', 'sender', { viewerId: 'other', decision: 'DENY' })).status, 403);
  assert.deepEqual(stored().permit, { decision: 'DENY' });
  assert.equal(stored().permitSeq, 1);
  assert.equal((viewPackage(db, 'p1', 'sender') as PackageView).permit, undefined);
  assert.equal((viewPackage(db, 'p1', 'sender') as PackageView).permitSeq, undefined);
});

test('WBS 12.4: a database from before answers were numbered gains permit_seq, and an old stored permit is answer zero', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE package_recipients (package_id TEXT NOT NULL, recipient_id TEXT NOT NULL, wrapped_key TEXT NOT NULL,
           viewer_total INTEGER NOT NULL DEFAULT 0, permit_json TEXT, PRIMARY KEY (package_id, recipient_id))`);
  db.prepare('INSERT INTO package_recipients (package_id, recipient_id, wrapped_key, permit_json) VALUES (?, ?, ?, ?)').run('p1', 'brian', 'k', '{"decision":"DENY"}');
  ensurePermitSeqColumn(db);
  ensurePermitSeqColumn(db);
  const row = db.prepare('SELECT permit_json, permit_seq FROM package_recipients').get() as { permit_json: string; permit_seq: number };
  assert.deepEqual({ ...row }, { permit_json: '{"decision":"DENY"}', permit_seq: 0 });
});

const request = (extra: Record<string, unknown> = {}) => ({ kind: 'PERMIT_REQUEST', at: 7, viewerId: 'viewer', unmet: ['NUM_VIEWERS'], summary: SUMMARY, ...extra });

test('patent 728, FR-25: a permit request carries the summary to the sender, and the server keeps control fields only', { timeout: 15000 }, async (t) => {
  const { post, listen, db } = await start(t, ORIGINAL);
  const sender = await listen('sender');
  const event = request();
  assert.equal((await post('p1/events', 'viewer', event)).status, 202);
  assert.deepEqual(await sender.next(), { channel: 'source', packageId: 'p1', event });
  const rows = db.prepare("SELECT detail_json FROM audit WHERE kind = 'PERMIT_REQUEST'").all() as { detail_json: string }[];
  assert.equal(rows.length, 1);
  assert.deepEqual(JSON.parse(rows[0]!.detail_json), { kind: 'PERMIT_REQUEST', at: 7, viewerId: 'viewer', unmet: ['NUM_VIEWERS'] });
});

test('patent 728, NFR-23: a permit request without its summary, or with a malformed one, is refused', async (t) => {
  const { post } = await start(t, ORIGINAL);
  const { summary: _gone, ...bare } = request();
  assert.equal((await post('p1/events', 'viewer', bare)).status, 400);
  for (const summary of ['faces', { ...SUMMARY, boxes: [] }, { ...SUMMARY, faceCount: -1 }, { ...SUMMARY, topScore: 3 }, { ...SUMMARY, location: { status: 'nearby' } }, null]) {
    assert.equal((await post('p1/events', 'viewer', request({ summary }))).status, 400, JSON.stringify(summary));
  }
});

test('NFR-23: the other event kinds stay control-only, summary and frame included', async (t) => {
  const { post } = await start(t, WITH_SA);
  const base = { at: 7, viewerId: 'viewer' };
  for (const event of [
    { kind: 'REFUSED', ...base, unmet: ['NUM_VIEWERS'] },
    { kind: 'CONCEALED', ...base, unmet: ['NUM_VIEWERS'] },
    { kind: 'DISPLAYED', ...base },
  ]) {
    assert.equal((await post('p1/events', 'viewer', event)).status, 202);
    assert.equal((await post('p1/events', 'viewer', { ...event, summary: SUMMARY })).status, 400, `${event.kind} summary`);
    assert.equal((await post('p1/events', 'viewer', { ...event, frameJpeg: jpeg(100) })).status, 400, `${event.kind} frame`);
  }
});

test('invariant 4, patent 728: a frame is accepted only for a package whose restrictions hold RECORD_SA, and goes to the sender alone', { timeout: 15000 }, async (t) => {
  const plain = await start(t, ORIGINAL);
  assert.equal((await plain.post('p1/events', 'viewer', request({ frameJpeg: jpeg(500) }))).status, 400);

  const { post, listen, db } = await start(t, WITH_SA);
  const sender = await listen('sender');
  const frame = jpeg(2000);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: frame }))).status, 202);
  assert.deepEqual(await sender.next(), { channel: 'source', packageId: 'p1', event: request({ frameJpeg: frame }) });
  // Not a recipient, and not the caller: still refused.
  assert.equal((await post('p1/events', 'other', request({ viewerId: 'other', frameJpeg: frame }))).status, 403);
  assert.equal((await post('p1/events', 'viewer', request({ viewerId: 'other', frameJpeg: frame }))).status, 403);
  const kept = JSON.stringify(db.prepare('SELECT * FROM audit').all());
  assert.equal(kept.includes(frame), false);
  assert.equal(kept.includes('summary'), false);
});

test('invariant 4: a frame is refused when the sender removed RECORD_SA, and accepted when the sender replaced the set to add it', async (t) => {
  const removed = await start(t, WITH_SA);
  await answer(removed.post, { decision: 'REMOVE', remove: ['RECORD_SA'] });
  assert.equal((await removed.post('p1/events', 'viewer', request({ frameJpeg: jpeg(500) }))).status, 400);

  const added = await start(t, ORIGINAL);
  assert.equal((await added.post('p1/events', 'viewer', request({ frameJpeg: jpeg(500) }))).status, 400);
  await answer(added.post, { decision: 'REPLACE', restrictions: WITH_SA });
  assert.equal((await added.post('p1/events', 'viewer', request({ frameJpeg: jpeg(500) }))).status, 202);
});

test('NFR-23: a frame must be a small JPEG: the cap is 32 KiB, and bytes that are not a JPEG are refused', async (t) => {
  const { post } = await start(t, WITH_SA);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: jpeg(MAX_FRAME_BYTES) }))).status, 202);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: jpeg(MAX_FRAME_BYTES + 1) }))).status, 400);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: toBase64Url(new Uint8Array(500).fill(7)) }))).status, 400);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: 'secret' }))).status, 400);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: jpeg(200_000) }))).status, 413);
  assert.equal((await post('p1/events', 'viewer', request({ frameJpeg: jpeg(500), faceBoxes: [] }))).status, 400);
});
