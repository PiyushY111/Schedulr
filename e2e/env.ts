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
  /** Phase 12: the plain host page for the embed journeys (another origin than the app). */
  embedHostPort: read('E2E_EMBED_HOST_PORT', '5274'),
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
  // .env points this at the dev API (:3100); "Connect" must come back to this stack's API.
  GOOGLE_OAUTH_REDIRECT_URI: `${API_URL}/api/v1/integrations/google/callback`,
  LOG_LEVEL: 'info',
};

/**
 * Phase 10: the stand-in push service the push journey listens on (HTTPS with a localhost-only
 * test certificate; see fixtures/push-tls/README.md).
 */
export const PUSH_SERVICE = {
  port: Number(read('E2E_PUSH_SERVICE_PORT', '4433')),
  certFile: new URL('./fixtures/push-tls/cert.pem', import.meta.url),
  keyFile: new URL('./fixtures/push-tls/key.pem', import.meta.url),
} as const;

/**
 * The worker sends Web Push: it must trust the stand-in's certificate and have VAPID keys (the
 * public dev keys from .env.example; never used outside development).
 */
export const WORKER_ENV: Record<string, string> = {
  ...APP_ENV,
  NODE_EXTRA_CA_CERTS: PUSH_SERVICE.certFile.pathname,
  VAPID_PUBLIC_KEY: read(
    'E2E_VAPID_PUBLIC_KEY',
    'BHPn9-XjDujDUA_s-IJ0-qNPNzJGZ1_W2ngIPfybLBw8zkfCrX4uK48dDCaB2jzTBhrYnZSA79CfcWuHshiZadI',
  ),
  VAPID_PRIVATE_KEY: read('E2E_VAPID_PRIVATE_KEY', 'vGpl9nYLRTUHOSBEb6Ti2S2Ma3LmjoSpKsYIM5_dL2Q'),
  VAPID_SUBJECT: 'mailto:dev@localhost.test',
};

/** The mailer relays to the dev Mailpit; its bounce listener avoids the dev mailer's 2525. */
export const MAILER_ENV: Record<string, string> = {
  ...APP_ENV,
  MAIL_DELIVERY_MODE: 'relay',
  SMTP_RELAY_HOST: 'localhost',
  SMTP_RELAY_PORT: read('E2E_MAILPIT_SMTP_PORT', '1025'),
  // Blank (= unset) so a relay login in a developer's .env (e.g. Gmail) does not make the mailer
  // demand STARTTLS from Mailpit, which has none.
  SMTP_RELAY_SECURE: 'false',
  SMTP_RELAY_USER: '',
  SMTP_RELAY_PASS: '',
  MAILER_INBOUND_PORT: read('E2E_MAILER_INBOUND_PORT', '2625'),
};

export const SEED_FILE = new URL('./.state/seed.json', import.meta.url);

/**
 * Phase 12: `embed.js` built for this stack's web app (global setup), and the host page that
 * loads it. `127.0.0.1` is a different site from `localhost`, so the frame is third-party.
 */
export const EMBED_BUILD_DIR = new URL('./.state/dist/embed/', import.meta.url);
export const EMBED_HOST_URL = `http://127.0.0.1:${E2E.embedHostPort}`;
