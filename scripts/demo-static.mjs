// Static file handler for `npm run demo`: serves the built web app from one directory.
// Nothing about this app should be cached, so every response is no-store.
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json; charset=utf-8',
};

/** True when the request is for the API or the socket, which the gateway answers instead. */
export const isApiPath = (url) => /^\/(api|ws)(\/|\?|$)/.test(url);

/** Serves `req` from `root`, or answers 404/405. Unknown paths without a dot get index.html (single-page app). */
export function serveStatic(root, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let path;
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const rel = normalize(path).replace(/^([/\\])+/, '');
  let file = join(root, rel);
  // A path that climbs out of the root is refused, never resolved.
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  let st;
  try {
    st = statSync(file);
    if (st.isDirectory()) { file = join(file, 'index.html'); st = statSync(file); }
  } catch {
    if (extname(rel) !== '') { res.writeHead(404, { 'Cache-Control': 'no-store' }).end('not found'); return; }
    file = join(root, 'index.html');
    try { st = statSync(file); } catch { res.writeHead(404).end('not built: run npm run build -w @guarded-view/web'); return; }
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}
