import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// HTTPS is mandatory: getUserMedia and Geolocation refuse to run from http://<lan-ip>.
// `npm run certs` at the repo root writes these two files (scripts/dev-certs.mjs).
const certDir = resolve(import.meta.dirname, '../../certs');
const certFile = resolve(certDir, 'dev.pem');
const keyFile = resolve(certDir, 'dev-key.pem');
const https = existsSync(certFile) && existsSync(keyFile)
  ? { cert: readFileSync(certFile), key: readFileSync(keyFile) }
  : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    ...(https ? { https } : {}),
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
