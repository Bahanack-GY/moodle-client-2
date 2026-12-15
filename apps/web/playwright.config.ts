import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end checks against `vite dev` with the MSW mocks (no backend needed).
 * Port 5180 (5000 = central server, 5173 = default web dev, 5174 = local backend).
 *   pnpm --filter @mc/web exec playwright install chromium   (once)
 *   pnpm --filter @mc/web test:e2e
 *   pnpm --filter @mc/web screenshots     -> apps/web/screenshots/*.png
 */
const PORT = Number(process.env.E2E_PORT ?? 5180);

export default defineConfig({
  testDir: './e2e',
  // Own output folder: the real-stack suite (e2e-real) may run at the same time.
  outputDir: './test-results/e2e-mocked',
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'fr-FR',
    timezoneId: 'Africa/Douala',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm exec vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
