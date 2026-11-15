import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pruneAuth } from './auth.ts';
import { DEFAULT_DB_PATH, openDatabase, pruneAudit } from './db.ts';
import { createGateway, type TlsFiles } from './gateway.ts';

/**
 * Starts the delivery service. Two modes, and plain HTTP never leaves the machine:
 *  - default (`npm run dev`): plain HTTP on 127.0.0.1:8787; Vite terminates HTTPS for the phone and
 *    proxies /api and /ws here.
 *  - TLS (`npm run start:https -w packages/server`, or GV_HTTPS=1): HTTPS/WSS on 0.0.0.0:8443 with the
 *    mkcert certificate, reachable from the phone directly (Stage 7 demo mode).
 * Nothing here ever holds a content key or plaintext.
 */

// TLS is on when asked for by environment variable or by the --https flag (the flag works in PowerShell too).
const TLS = process.env['GV_HTTPS'] === '1' || process.argv.includes('--https');
// Only the TLS mode listens on the network; plain HTTP stays on loopback.
const HOST = TLS ? '0.0.0.0' : '127.0.0.1';
const PORT = Number(process.env['PORT'] ?? (TLS ? 8443 : 8787));
// `npm run certs` writes the certificate to certs/ at the repo root, three folders up from this file.
const CERT_DIR = resolve(import.meta.dirname, '../../../certs');

/** Reads certs/dev.pem and certs/dev-key.pem, or stops the server: TLS mode never falls back to plain HTTP. */
function loadCertificate(): TlsFiles {
  try {
    return { cert: readFileSync(resolve(CERT_DIR, 'dev.pem')), key: readFileSync(resolve(CERT_DIR, 'dev-key.pem')) };
  } catch {
    console.error(`[server] TLS requested but no certificate in ${CERT_DIR}. Run \`npm run certs\` first (README, "HTTPS for the phone").`);
    process.exit(1);
  }
}

const db = openDatabase(process.env['GV_DB'] ?? DEFAULT_DB_PATH);

// Housekeeping on start and every hour: 90-day audit retention (NFR-25) and expired logins.
const pruned = pruneAudit(db);
if (pruned > 0) console.log(`[audit] pruned ${pruned} records older than 90 days`);
pruneAuth(db);
setInterval(() => {
  pruneAudit(db);
  pruneAuth(db);
}, 60 * 60 * 1000).unref();

// Build the gateway, with the certificate only in TLS mode, and start listening.
const { server } = createGateway(db, TLS ? { tls: loadCertificate() } : {});
server.listen(PORT, HOST, () => {
  const scheme = TLS ? 'https' : 'http';
  console.log(`[server] listening on ${scheme}://${HOST}:${PORT}  (api: /api/health, ws: /ws, token auth on)`);
});
