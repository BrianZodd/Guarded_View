import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';
import { RESTRICTION_TYPES } from '@guarded-view/core';
import { openDatabase, pruneAudit } from './db.ts';

/**
 * Plain HTTP on localhost only. In development Vite terminates HTTPS for the phone and proxies
 * /api and /ws here; in the demo build the same process serves packages/web/dist over HTTPS
 * (Stage 7 of BLUEPRINT.md). Nothing here ever holds a content key or plaintext.
 */
const PORT = Number(process.env['PORT'] ?? 8787);
const db = openDatabase(process.env['GV_DB'] ?? 'data/guarded-view.sqlite');

const pruned = pruneAudit(db);
if (pruned > 0) console.log(`[audit] pruned ${pruned} records older than 90 days`);
setInterval(() => pruneAudit(db), 60 * 60 * 1000).unref();

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/api/health') {
    json(res, 200, {
      ok: true,
      now: Date.now(),
      restrictionTypes: RESTRICTION_TYPES,
      node: process.version,
    });
    return;
  }
  json(res, 404, { error: 'not found' });
}

const server = createServer(handle);

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ channel: 'system', hello: true, at: Date.now() }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[server] listening on http://127.0.0.1:${PORT}  (api: /api/health, ws: /ws)`);
});
