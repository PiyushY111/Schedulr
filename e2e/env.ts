/**
 * Where the E2E stack runs. It reuses the dev services (`pnpm infra:up`: Postgres, Redis,
 * Mailpit) with its own database and Redis index, and starts the apps on their own ports so a
 * running `pnpm dev` is left alone.
 */
const read = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
};

export const E2E = {
  databaseUrl: read(
    'E2E_DATABASE_URL',
    'postgresql://scheduler:scheduler@localhost:5432/scheduler_e2e',
  ),
  redisUrl: read('E2E_REDIS_URL', 'redis://localhost:6390/1'),
  mailpitUrl: read('E2E_MAILPIT_URL', 'http://localhost:8025'),
  apiPort: read('E2E_API_PORT', '3200'),
  webPort: read('E2E_WEB_PORT', '5273'),
  ci: process.env.CI === 'true',
} as const;

export const API_URL = `http://localhost:${E2E.apiPort}`;
export const WEB_URL = `http://localhost:${E2E.webPort}`;

/** Env for the API and worker processes Playwright starts (overrides `.env`). */
export const APP_ENV: Record<string, string> = {
  NODE_ENV: 'development',
  API_PORT: E2E.apiPort,
  API_PUBLIC_URL: API_URL,
  WEB_PUBLIC_URL: WEB_URL,
  CORS_ORIGINS: WEB_URL,
  DATABASE_URL: E2E.databaseUrl,
  REDIS_URL: E2E.redisUrl,
  CALENDAR_PROVIDER: 'fake',
  LOG_LEVEL: 'info',
};

/** The mailer relays to the dev Mailpit; its bounce listener avoids the dev mailer's 2525. */
export const MAILER_ENV: Record<string, string> = {
  ...APP_ENV,
  MAIL_DELIVERY_MODE: 'relay',
  SMTP_RELAY_HOST: 'localhost',
  SMTP_RELAY_PORT: read('E2E_MAILPIT_SMTP_PORT', '1025'),
  MAILER_INBOUND_PORT: read('E2E_MAILER_INBOUND_PORT', '2625'),
};

export const SEED_FILE = new URL('./.state/seed.json', import.meta.url);
