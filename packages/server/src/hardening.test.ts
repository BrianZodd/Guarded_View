import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connect as netConnect, type AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { openDatabase } from './db.ts';
import { createGateway } from './gateway.ts';
import { WS_UNAUTHORIZED } from './push.ts';

/**
 * NFR-09 (fail closed, stay up): nothing a client sends before or after logging in may end the process.
 * A throw that escapes a handler would be reported by node:test as a failure of the running test.
 */

async function start(t: TestContext, db: DatabaseSync) {
  const gateway = createGateway(db);
  await new Promise<void>((done) => gateway.server.listen(0, '127.0.0.1', done));
  const { port } = gateway.server.address() as AddressInfo;
  t.after(() => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    gateway.server.close();
  });
  return { port, base: `http://127.0.0.1:${port}` };
}

/** Sends raw bytes and resolves with everything the server wrote before it closed the connection (or 1.5 s). */
function raw(port: number, ...chunks: (string | Buffer)[]): Promise<Buffer> {
  return new Promise((done) => {
    const out: Buffer[] = [];
    const socket = netConnect(port, '127.0.0.1');
    socket.on('error', () => {});
    socket.on('data', (d) => out.push(Buffer.from(d)));
    socket.on('close', () => done(Buffer.concat(out)));
    socket.setTimeout(1500, () => socket.destroy());
    void (async () => {
      for (const chunk of chunks) {
        socket.write(chunk);
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
  });
}

const upgrade = (target: string) =>
  `GET ${target} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;

async function alive(base: string): Promise<void> {
  assert.equal((await fetch(`${base}/api/health`)).status, 200, 'the server still answers');
}

test('NFR-09: a request target that is not a valid URL gets 400 and the server keeps running', async (t) => {
  const { port, base } = await start(t, openDatabase(':memory:'));
  const answer = (await raw(port, 'GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).toString();
  assert.match(answer, /^HTTP\/1\.1 400 /);
  await alive(base);
});

test('NFR-09: an upgrade with an invalid target is dropped and the server keeps running', async (t) => {
  const { port, base } = await start(t, openDatabase(':memory:'));
  await raw(port, upgrade('//['));
  await alive(base);
});

test('NFR-09, FR-14: a bad-token socket that sends a malformed frame cannot end the process', async (t) => {
  const { port, base } = await start(t, openDatabase(':memory:'));
  // 0x81 0x01 0x41 is an unmasked text frame, which a server must reject.
  const answer = await raw(port, upgrade('/ws?token=x'), Buffer.from([0x81, 0x01, 0x41]));
  assert.match(answer.toString('latin1'), /^HTTP\/1\.1 101 /, 'the 4401 close needs the handshake to complete');
  await alive(base);
});

test('NFR-09: an authenticated socket that sends a malformed or oversized frame cannot end the process', async (t) => {
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO identities (id, signing_jwk, wrapping_jwk, created_at) VALUES (?, ?, ?, ?)').run('amaurys', '{}', '{}', Date.now());
  db.prepare('INSERT INTO sessions (token, id, expires_at) VALUES (?, ?, ?)').run('tok', 'amaurys', Date.now() + 60_000);
  const { port, base } = await start(t, db);
  await raw(port, upgrade('/ws?token=tok'), Buffer.from([0x81, 0x01, 0x41]));
  await alive(base);

  // The server never reads client frames, so a big one is refused with 1009 instead of buffered.
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=tok`);
  await new Promise((r) => ws.once('message', r));
  const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)));
  ws.send('x'.repeat(100_000));
  assert.equal(await closed, 1009);
  await alive(base);
});

test('FR-14: a bad token still ends in close code 4401', async (t) => {
  const { port } = await start(t, openDatabase(':memory:'));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=nope`);
  const code = await new Promise<number>((r) => ws.once('close', (c) => r(c)));
  assert.equal(code, WS_UNAUTHORIZED);
});
