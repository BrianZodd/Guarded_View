import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { IDBFactory } from 'fake-indexeddb';
import WebSocket from 'ws';
import { openDatabase } from '../../packages/server/src/db.ts';
import { createGateway } from '../../packages/server/src/gateway.ts';
import { createSenderApi } from '../../packages/web/src/api.http.ts';
import { createDeviceKeyStore } from '../../packages/web/src/ss1/keystore.ts';
import { createDeviceIdentity } from '../../packages/web/src/ss1/deviceIdentity.ts';
import { createSourceRequests } from '../../packages/web/src/ss1/sourceRequests.ts';
import { armGate, release, disarmGate } from '../../packages/web/src/ss1/keyGate.ts';
import { linkIdentities } from '../../packages/web/src/ui/identityLinker.ts';
import { bindPackage } from '../../packages/web/src/ui/packageBinder.ts';

// Real gateway, SQLite, WebSockets and Web Crypto. IndexedDB is emulated; this is not a phone demo.
test('FR-14, FR-15, FR-21, FR-24, FR-25: durable identity through broker and targeted source response', { timeout: 15000 }, async t => {
  const db = openDatabase(':memory:');
  const gateway = createGateway(db);
  await new Promise(resolve => gateway.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${gateway.server.address().port}`;
  const sockets = [];
  t.after(async () => {
    disarmGate();
    for (const socket of sockets) socket.terminate();
    gateway.push.close();
    gateway.server.closeAllConnections();
    await new Promise(resolve => gateway.server.close(resolve));
    db.close();
  });

  async function device(id) {
    const factory = new IDBFactory();
    let token;
    const api = createSenderApi(base, async (...args) => {
      const response = await fetch(...args);
      if (new URL(args[0]).pathname === '/api/auth/verify' && response.ok) {
        token = (await response.clone().json()).token;
      }
      return response;
    });
    const identity = createDeviceIdentity(createDeviceKeyStore(factory));
    await identity.register(api, id);
    const reloaded = createDeviceIdentity(createDeviceKeyStore(factory));
    assert.equal(await reloaded.restore(api), id);
    const call = (path, body) => fetch(base + path, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws?token=' + encodeURIComponent(token));
    sockets.push(socket);
    await once(socket, 'open');
    return { api, identity: reloaded, call, socket };
  }
  const sender = await device('sender');
  const alice = await device('alice');
  const bob = await device('bob');
  const outsider = await device('outsider');
  const restrictions = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
  const linked = await linkIdentities(await sender.api.users(), ['alice', 'bob'], restrictions);
  assert.equal(linked.ok, true);
  const pkg = await bindPackage({ senderId: 'sender', title: 'SS1 test', contentType: 'text/plain',
    plaintext: new TextEncoder().encode('private test content'), restrictions, recipients: linked.recipients });
  await sender.api.send(pkg);

  const keyPath = `/api/packages/${pkg.id}/key`;
  const keyReply = await alice.call(keyPath);
  assert.equal(keyReply.status, 200);
  const { wrappedKey } = await keyReply.json();
  const key = await alice.identity.unwrap(wrappedKey);
  assert.equal(key.extractable, false);
  await assert.rejects(outsider.identity.unwrap(wrappedKey));
  assert.equal((await outsider.call(keyPath)).status, 403);
  const allow = { at: Date.now(), allow: true, verdicts: [], unmet: [], latencyMs: 0 };
  armGate(key);
  await assert.rejects(release(pkg, { ...allow, allow: false }));
  await assert.rejects(release(pkg, allow));
  armGate(key);
  const url = await release(pkg, allow);
  assert.equal(await (await fetch(url)).text(), 'private test content');
  disarmGate();
  await assert.rejects(fetch(url));

  const controller = createSourceRequests(async (id, body) => {
    assert.equal((await sender.call(`/api/packages/${id}/permit`, body)).status, 202);
  });
  for (const kind of ['REFUSED', 'PERMIT_REQUEST']) {
    const incoming = once(sender.socket, 'message');
    assert.equal((await alice.call(`/api/packages/${pkg.id}/events`, {
      kind, viewerId: 'alice', at: Date.now(), unmet: ['NUM_VIEWERS'],
      ...(kind === 'PERMIT_REQUEST' ? { summary: { at: Date.now(), faceCount: 2, topScore: 0.9 } } : {}),
    })).status, 202);
    const [data] = await incoming;
    controller.receive(JSON.parse(data.toString()));
  }
  assert.equal(controller.list().length, 1);
  const bobMessages = [];
  bob.socket.on('message', data => bobMessages.push(JSON.parse(data.toString())));
  const response = once(alice.socket, 'message');
  await controller.respond(pkg.id, 'alice', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  const [data] = await response;
  assert.deepEqual(JSON.parse(data.toString()), { channel: 'recipient', packageId: pkg.id,
    permit: { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }, seq: 1 });
  // Allow another event-loop turn for an accidental broadcast to arrive.
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(bobMessages, []);
  assert.equal(controller.list().length, 0);

  assert.equal((await sender.call(`/api/packages/${pkg.id}/revoke`)).status, 204);
  const refused = await alice.call(keyPath);
  assert.equal(refused.status, 403);
  assert.deepEqual(await refused.json(), { refused: true, reason: 'REVOKED' });
  const rows = JSON.stringify(db.prepare('SELECT * FROM packages').all());
  assert.equal(rows.includes('private test content'), false);
});
