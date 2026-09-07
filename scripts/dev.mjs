// Starts the API server and the Vite dev server together. Zero dependencies.
// The phone loads the app from Vite over HTTPS; Vite proxies /api and /ws to the server.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('certs/dev.pem')) {
  console.error('No dev certificate found. Run `npm run certs` first (see README, "HTTPS for the phone").');
  process.exit(1);
}

const procs = [
  ['server', ['run', 'dev', '-w', 'packages/server']],
  ['web', ['run', 'dev', '-w', 'packages/web']],
].map(([name, args]) => {
  const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  p.on('exit', (code) => {
    console.error(`[${name}] exited with code ${code}`);
    for (const other of procs) if (other !== p && other.exitCode === null) other.kill();
    process.exit(code ?? 1);
  });
  return p;
});

process.on('SIGINT', () => {
  for (const p of procs) p.kill();
  process.exit(0);
});
