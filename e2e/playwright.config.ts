import { defineConfig } from '@playwright/test'

// Requires local Postgres running and `server/.env` configured (same
// setup as the README's "Running locally" section) — this isn't wired
// into any CI yet, it's a local regression suite you run by hand.
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  // Forced to 1: every spec file drives the same single dev server
  // process (and the same real Postgres instance) with no test-level
  // isolation between files — there's one shared SSE subscriber registry,
  // one shared connection pool, one event loop. Running spec files
  // concurrently doesn't hit a bug, it just contends that one server for
  // CPU and DB connections, and the most timing-sensitive test (SSE
  // reconnect-and-catch-up, which waits on a real client-side retry
  // timer) was the one that occasionally missed its timeout under that
  // load. Confirmed: that test passed reliably in isolation and failed
  // intermittently only under the default multi-worker run — a real
  // server/DB load issue, not a synchronization bug worth masking with
  // retries.
  workers: 1,
  use: {
    baseURL: 'http://localhost:5173',
  },
  webServer: [
    {
      command: 'npm run dev',
      cwd: '../server',
      url: 'http://localhost:4000/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: 'npm run dev -- --port 5173',
      cwd: '../client',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
})
