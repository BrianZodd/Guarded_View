// `npm run demo`: the showcase build in one process and no Vite. Builds the web app, then serves it and the
// API from one HTTPS origin on the LAN with the mkcert certificate (Stage 7 "HTTPS static mode").
// The gateway is imported unchanged; only the request listener is wrapped so non-API paths get the files.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase, pruneAudit } from '../packages/server/src/db.ts';
import { pruneAuth } from '../packages/server/src/auth.ts';
import { createGateway } from '../packages/server/src/gateway.ts';
import { isApiPath, serveStatic } from './demo-static.mjs';

/** The gateway with static files in front of it. `tls` is {cert, key}, or omitted for a plain-HTTP test server. */
export function createDemoServer(db, root, tls) {
  const gateway = createGateway(db, tls ? { tls } : {});
  const api = gateway.server.listeners('request')[0];
  gateway.server.removeAllListeners('request');
  gateway.server.on('request', (req, res) => (isApiPath(req.url ?? '/') ? api(req, res) : serveStatic(root, req, res)));
  return gateway;
}

function lanAddresses() {
  return Object.values(networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const certFile = resolve('certs/dev.pem');
  const keyFile = resolve('certs/dev-key.pem');
  if (!existsSync(certFile) || !existsSync(keyFile)) {
    console.error('No dev certificate found. Run `npm run certs` first, from your own terminal (README, "HTTPS for the phone").');
    process.exit(1);
  }
  if (!process.argv.includes('--skip-build')) {
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build', '-w', '@guarded-view/web'], {
      stdio: 'inherit', shell: process.platform === 'win32',
    });
  }
  const root = resolve('packages/web/dist');
  if (!existsSync(resolve(root, 'index.html'))) {
    console.error('packages/web/dist has no index.html: the build failed.');
    process.exit(1);
  }
  // The same database file `npm run dev` uses, so accounts made there still exist.
  const db = openDatabase(process.env.GV_DB ?? resolve('packages/server/data/guarded-view.sqlite'));
  pruneAudit(db);
  pruneAuth(db);
  const port = Number(process.env.PORT ?? 8443);
  const { server } = createDemoServer(db, root, { cert: readFileSync(certFile), key: readFileSync(keyFile) });
  server.listen(port, '0.0.0.0', () => {
    console.log('\nGuarded View demo build, HTTPS, no Vite. Open on the phone (and the laptop):');
    for (const ip of lanAddresses()) console.log(`  https://${ip}:${port}/`);
    console.log(`  https://localhost:${port}/   (this laptop)`);
    console.log('The address must be one the certificate covers: npm run certs lists them. Ctrl+C stops it.\n');
  });
}
