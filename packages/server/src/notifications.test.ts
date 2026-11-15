import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';

test('FR-25, FR-14, NFR-23: control events route only to the sender; permits only to the named recipient', { timeout: 15000 }, async t => {
  const db = openDatabase(':memory:');
  for (const id of ['sender', 'viewer', 'other']) {
    db.prepare('INSERT INTO identities VALUES (?, ?, ?, ?)').run(id, '{}', '{}', Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(id, id, Date.now() + 60000);
  }
  db.prepare(`INSERT INTO packages (id,sender_id,created_at,content_type,title,restrictions_json,restriction_digest,iv,ciphertext)
    VALUES ('p1','sender',0,'text/plain','test','{}','digest','iv','ciphertext')`).run();
  db.prepare('INSERT INTO package_recipients (package_id,recipient_id,wrapped_key) VALUES (?,?,?)').run('p1','viewer','wrapped');
  const { server, push } = createGateway(db);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  t.after(() => { push.close(); server.closeAllConnections(); server.close(); db.close(); });
  const connect = async (token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    await new Promise(resolve => ws.once('message', resolve));
    t.after(() => ws.close());
    return ws;
  };
  const sender = await connect('sender');
  const viewer = await connect('viewer');
  const next = (ws: WebSocket) => new Promise<unknown>(resolve => ws.once('message', bytes => resolve(JSON.parse(bytes.toString()))));
  const post = (path: string, token: string, body: unknown) => fetch(`http://127.0.0.1:${port}/api/packages/${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  for (const kind of ['REFUSED', 'PERMIT_REQUEST']) {
    // A permit request carries the summary of the situation (patent 728); a refusal is control-only.
    const event = { kind, at: Date.now(), viewerId: 'viewer', unmet: ['NUM_VIEWERS'],
      ...(kind === 'PERMIT_REQUEST' ? { summary: { at: 1, faceCount: 2, topScore: 0.9 } } : {}) };
    const received = next(sender);
    assert.equal((await post('p1/events','viewer',event)).status,202);
    assert.deepEqual(await received, { channel: 'source', packageId: 'p1', event });
    for (const field of ['summary','frameJpeg','plaintext','contentKey','ciphertext']) {
      assert.equal((await post('p1/events','viewer',{ ...event, [field]: 'secret' })).status,400);
    }
    assert.equal((await post('p1/events','viewer',{ ...event, viewerId: 'other' })).status,403);
    assert.equal((await post('p1/events','other',{ ...event, viewerId: 'other' })).status,403);
    assert.equal((await post('p1/events','missing',event)).status,401);
  }
  for (const event of [
    { kind: 'DISPLAYED', at: Date.now(), viewerId: 'viewer' },
    { kind: 'CONCEALED', at: Date.now(), viewerId: 'viewer', unmet: ['NUM_VIEWERS'] },
  ]) {
    const received = next(sender);
    assert.equal((await post('p1/events','viewer',event)).status,202);
    assert.deepEqual(await received, { channel: 'source', packageId: 'p1', event });
    assert.equal((await post('p1/events','viewer',{ ...event, frameJpeg: 'secret' })).status,400);
    assert.equal((await post('p1/events','viewer',{ ...event, viewerId: 'other' })).status,403);
  }
  assert.equal((await post('p1/events','viewer',{ kind: 'DISPLAYED', at: 1, viewerId: 'viewer', unmet: [] })).status,400);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit WHERE kind IN ('DISPLAYED','CONCEALED')").get()?.n, 2);
  for (const [i, permit] of [{ decision: 'DENY' },{ decision: 'REMOVE', remove: ['NUM_VIEWERS'] },
    { decision: 'REPLACE', restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] } }].entries()) {
    const received = next(viewer);
    assert.equal((await post('p1/permit','sender',{ viewerId: 'viewer', ...permit })).status,202);
    // The push carries the answer as given and the server's count of answers for this recipient.
    assert.deepEqual(await received, { channel: 'recipient', packageId: 'p1', permit, seq: i + 1 });
    assert.equal((await post('p1/permit','other',{ viewerId: 'viewer', ...permit })).status,403);
    assert.equal((await post('p1/permit','sender',{ viewerId: 'other', ...permit })).status,403);
  }
  assert.deepEqual(await (await post('p1/key','viewer',{})).json(), { wrappedKey: 'wrapped' });
  assert.equal((await post('p1/key','other',{})).status,403);
  assert.equal((await post('unknown/key','viewer',{})).status,403);
  assert.equal((await post('p1/revoke','sender',{})).status,204);
  assert.deepEqual(await (await post('p1/key','viewer',{})).json(), { refused: true, reason: 'REVOKED' });
  assert.equal((await post('p1/events','viewer',{ kind: 'REFUSED', at: 1, viewerId: 'viewer', unmet: [] })).status,409);
  assert.equal((await post('p1/permit','sender',{ viewerId: 'viewer', decision: 'DENY' })).status,409);
  const audit = JSON.stringify(db.prepare('SELECT detail_json FROM audit').all());
  assert.equal(audit.includes('secret'),false);
  assert.equal(audit.includes('wrapped'),false);
});
