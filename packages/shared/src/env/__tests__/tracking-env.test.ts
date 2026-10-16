import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, workerEnvSchema } from '../schemas';
import { DEV_EMAIL_TRACKING_SECRET } from '../tracking';

/** Phase 10 M8: open/click tracking flag and keys, and how long email bodies are kept. */
const SECRET = 'a-real-tracking-secret-0123456789abcdefgh';
const OLD = 'an-older-tracking-secret-0123456789abcdefg';
const base = {
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6379',
};
const api = {
  ...base,
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};
const productionWorker = {
  ...base,
  NODE_ENV: 'production',
  WEB_PUBLIC_URL: 'https://scheduler.example.com',
  API_PUBLIC_URL: 'https://api.scheduler.example.com',
  EMAIL_DEFAULT_DOMAIN: 'mail.example.com',
  EMAIL_UNSUBSCRIBE_SECRET: 'unsubscribe-secret-0123456789abcdefghijk',
  TOKEN_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID: '1',
};

describe('email tracking settings', () => {
  it('are off by default, with the dev key outside production', () => {
    const worker = loadEnv(workerEnvSchema, base);
    const apiEnv = loadEnv(apiEnvSchema, api);

    expect(worker).toMatchObject({
      EMAIL_TRACKING_ENABLED: false,
      EMAIL_TRACKING_SECRET: DEV_EMAIL_TRACKING_SECRET,
      EMAIL_BODY_RETENTION_DAYS: 30,
    });
    expect(worker.EMAIL_TRACKING_SECRET_PREVIOUS).toBeUndefined();
    expect(apiEnv).toMatchObject({
      EMAIL_TRACKING_ENABLED: false,
      EMAIL_TRACKING_SECRET: DEV_EMAIL_TRACKING_SECRET,
    });
  });

  it('take the active and the previous key during a rotation', () => {
    const env = loadEnv(workerEnvSchema, {
      ...base,
      EMAIL_TRACKING_ENABLED: 'true',
      EMAIL_TRACKING_SECRET: SECRET,
      EMAIL_TRACKING_SECRET_PREVIOUS: OLD,
    });

    expect(env).toMatchObject({
      EMAIL_TRACKING_ENABLED: true,
      EMAIL_TRACKING_SECRET: SECRET,
      EMAIL_TRACKING_SECRET_PREVIOUS: OLD,
    });
  });

  it('refuse a short key', () => {
    expect(() => loadEnv(workerEnvSchema, { ...base, EMAIL_TRACKING_SECRET: 'short' })).toThrow(
      EnvValidationError,
    );
  });

  it('need a real key in production once tracking is on', () => {
    expect(() =>
      loadEnv(workerEnvSchema, { ...productionWorker, EMAIL_TRACKING_ENABLED: 'true' }),
    ).toThrow(/EMAIL_TRACKING_SECRET/);

    const off = loadEnv(workerEnvSchema, productionWorker);
    expect(off.EMAIL_TRACKING_SECRET).toBeUndefined();

    const on = loadEnv(workerEnvSchema, {
      ...productionWorker,
      EMAIL_TRACKING_ENABLED: 'true',
      EMAIL_TRACKING_SECRET: SECRET,
    });
    expect(on.EMAIL_TRACKING_SECRET).toBe(SECRET);
  });

  it('keep bodies 0–365 days (0 = drop them once the mail is settled)', () => {
    expect(loadEnv(workerEnvSchema, { ...base, EMAIL_BODY_RETENTION_DAYS: '0' })).toMatchObject({
      EMAIL_BODY_RETENTION_DAYS: 0,
    });
    for (const bad of ['-1', '366', '1.5', 'forever']) {
      expect(() => loadEnv(workerEnvSchema, { ...base, EMAIL_BODY_RETENTION_DAYS: bad })).toThrow(
        EnvValidationError,
      );
    }
  });
});
