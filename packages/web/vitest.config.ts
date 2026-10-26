import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts: the app config reads the mkcert files and loads the React
// plugin, neither of which a test run needs. jsdom gives react-dom a document to commit into.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
