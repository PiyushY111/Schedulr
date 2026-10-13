import { defineConfig, devices } from '@playwright/test';

import { API_URL, APP_ENV, E2E, MAILER_ENV, WEB_URL, WORKER_ENV } from './env.ts';

const REPO_ROOT = new URL('..', import.meta.url).pathname;
const SERVER_TIMEOUT_MS = 120_000;
/** The full journey waits on the worker (outbox → email) several times. */
const TEST_TIMEOUT_MS = 120_000;

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: TEST_TIMEOUT_MS,
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: E2E.ci ? 1 : 0,
  forbidOnly: E2E.ci,
  reporter: E2E.ci ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], timezoneId: 'America/New_York' } },
    { name: 'mobile', use: { ...devices['Pixel 7'], timezoneId: 'America/New_York' } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @scheduler/api dev',
      cwd: REPO_ROOT,
      url: `${API_URL}/api/v1/health`,
      env: APP_ENV,
      reuseExistingServer: !E2E.ci,
      timeout: SERVER_TIMEOUT_MS,
    },
    {
      command: 'pnpm --filter @scheduler/worker dev',
      cwd: REPO_ROOT,
      // Phase 10: trusts the push journey's stand-in push service and signs with dev VAPID keys.
      env: WORKER_ENV,
      wait: { stdout: /Worker service started/ },
      reuseExistingServer: !E2E.ci,
      timeout: SERVER_TIMEOUT_MS,
    },
    {
      // Phase 7: the worker stores mail; the mailer delivers it (relay mode → Mailpit).
      command: 'pnpm --filter @scheduler/mailer dev',
      cwd: REPO_ROOT,
      env: MAILER_ENV,
      wait: { stdout: /Mailer started/ },
      reuseExistingServer: !E2E.ci,
      timeout: SERVER_TIMEOUT_MS,
    },
    {
      command: `pnpm --filter @scheduler/web exec vite --port ${E2E.webPort} --strictPort`,
      cwd: REPO_ROOT,
      url: WEB_URL,
      env: { API_PORT: E2E.apiPort },
      reuseExistingServer: !E2E.ci,
      timeout: SERVER_TIMEOUT_MS,
    },
  ],
});
