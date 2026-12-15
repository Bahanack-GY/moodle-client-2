import { defineConfig, devices } from '@playwright/test';

/**
 * UI end-to-end tests against the REAL stack (no mocks): dev Moodle + central
 * server + a production build of the web app, and the packaged desktop app.
 *
 * Prerequisites:
 *   pnpm stack:up && pnpm moodle:setup
 *   AUTH_RATE_LIMIT_PER_MIN=100 pnpm server:dev                    (central on :5000)
 *   pnpm --filter @mc/web build && pnpm --filter @mc/web preview --port 5173 --strictPort
 *   pnpm package:desktop -- --dir                                   (desktop.spec only)
 * Run:
 *   pnpm --filter @mc/web test:e2e:real
 *
 * Serial on purpose: the tests share one Moodle and some change its state.
 */
export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:5173',
    locale: 'fr-FR',
    timezoneId: 'Africa/Douala',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1366, height: 860 },
  },
  projects: [
    { name: 'web', testMatch: /web-.*\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
    { name: 'desktop', testMatch: /desktop\.spec\.ts/ },
  ],
});
