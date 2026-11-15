import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../packages/server/src/db.ts';
import { createDemoServer } from './demo.mjs';

// Run with: node --test scripts/demo.test.mjs. Plain HTTP on an ephemeral port; the TLS wrapper is the gateway's own.
test('npm run demo: static files and the API share one origin, nothing escapes the build folder', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'gv-demo-'));
  mkdirSync(join(root, 'models'));
  writeFileSync(join(root, 'index.html'), '<p>app</p>');
  writeFileSync(join(root, 'models', 'm.tflite'), 'bin');
  const db = openDatabase(':memory:');
  const gateway = createDemoServer(db, root);
  await new Promise((r) => gateway.server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    gateway.push.close();
    gateway.server.closeAllConnections();
    await new Promise((r) => gateway.server.close(r));
    db.close();
    rmSync(root, { recursive: true });
  });
  const base = `http://127.0.0.1:${gateway.server.address().port}`;

  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('cache-control'), 'no-store');
  assert.equal(await index.text(), '<p>app</p>');
  assert.equal((await fetch(`${base}/inbox/anything`)).status, 200, 'unknown path without a dot is the app');
  assert.equal((await fetch(`${base}/models/m.tflite`)).headers.get('content-type'), 'application/octet-stream');
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  assert.ok([403, 404].includes((await fetch(`${base}/..%2f..%2fpackage.json`)).status), 'a path climbing out of the folder is never served');
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.ok((await health.json()), 'the gateway still answers /api');
});
