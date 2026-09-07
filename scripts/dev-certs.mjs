// Generates a locally-trusted HTTPS certificate for the dev servers with mkcert.
// getUserMedia, Geolocation and screen APIs only work in a secure context, and
// http://<laptop-ip>:5173 from the phone is not one (README, "HTTPS for the phone").
// This script never touches the system trust store; `mkcert -install` is a manual step.
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // link-local, not routable
      out.push({ name, address: a.address });
    }
  }
  return out;
}

try {
  execFileSync('mkcert', ['-version'], { stdio: 'ignore' });
} catch {
  console.error('mkcert is not installed. Install it with `winget install FiloSottile.mkcert` (Windows) or `brew install mkcert` (macOS).');
  process.exit(1);
}

const addrs = lanAddresses();
const names = ['localhost', '127.0.0.1', '::1', ...addrs.map((a) => a.address)];
mkdirSync('certs', { recursive: true });
execFileSync('mkcert', ['-cert-file', 'certs/dev.pem', '-key-file', 'certs/dev-key.pem', ...names], { stdio: 'inherit' });

const caroot = execFileSync('mkcert', ['-CAROOT']).toString().trim();
console.log('\nCertificate written to certs/dev.pem for:', names.join(', '));
console.log('\nLAN addresses found:');
for (const a of addrs) console.log(`  ${a.address}  (${a.name})`);
console.log(`\nTo make the phone trust it, copy this file to the phone and install it as a CA certificate:\n  ${join(caroot, 'rootCA.pem')}`);
console.log('  Android: Settings > Security > Encryption & credentials > Install a certificate > CA certificate');
console.log('\nTo make THIS machine trust it (desktop Chrome), run once, by hand:  mkcert -install');
if (!existsSync('certs/dev.pem')) process.exit(1);
