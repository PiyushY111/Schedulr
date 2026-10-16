import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DEV_TOKEN_ENCRYPTION_KEYS } from '../../crypto';
import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, workerEnvSchema } from '../schemas';

const dev = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

const production = {
  ...dev,
  NODE_ENV: 'production',
  API_PUBLIC_URL: 'https://api.example.com',
  WEB_PUBLIC_URL: 'https://app.example.com',
  CORS_ORIGINS: 'https://app.example.com',
  SESSION_COOKIE_NAME: '__Host-sid',
  CSRF_SECRET: 'x'.repeat(32),
  // Phase 8 M2: bot protection is on by default in production.
  TURNSTILE_SITE_KEY: 'site-key',
  TURNSTILE_SECRET_KEY: 'secret-key',
  SIGNING_SECRET: 's'.repeat(32),
  SNIPPET_SIGNING_SECRET: 'n'.repeat(32),
  EMAIL_UNSUBSCRIBE_SECRET: 'u'.repeat(32),
  TRUST_PROXY: '1',
  STORAGE_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  STORAGE_BUCKET: 'schedulr',
  STORAGE_ACCESS_KEY_ID: 'key-id',
  STORAGE_SECRET_ACCESS_KEY: 'key-secret',
  EMAIL_DEFAULT_DOMAIN: 'example.com',
};

const realKeys = `1:${randomBytes(32).toString('base64')},2:${randomBytes(32).toString('base64')}`;

const problems = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.message;
    throw error;
  }
  return '';
};

describe.each([
  ['api', apiEnvSchema],
  ['worker', workerEnvSchema],
] as const)('%s token encryption keys', (_app, schema) => {
  it('defaults to the dev keyring outside production', () => {
    const env = loadEnv(schema, dev);

    expect(env.TOKEN_ENCRYPTION_KEYS).toBe(DEV_TOKEN_ENCRYPTION_KEYS);
    expect(env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID).toBe(1);
  });

  it('accepts a real keyring with an active id', () => {
    const env = loadEnv(schema, {
      ...production,
      TOKEN_ENCRYPTION_KEYS: realKeys,
      TOKEN_ENCRYPTION_ACTIVE_KEY_ID: '2',
    });

    expect(env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID).toBe(2);
  });

  it('names the problem with a bad keyring', () => {
    const message = problems(() =>
      loadEnv(schema, {
        ...dev,
        TOKEN_ENCRYPTION_KEYS: realKeys,
        TOKEN_ENCRYPTION_ACTIVE_KEY_ID: '3',
      }),
    );

    expect(message).toContain('TOKEN_ENCRYPTION_KEYS');
    expect(message).toContain('active key 3 is not in the list');
  });

  it('requires keys in production and refuses the dev key there', () => {
    expect(problems(() => loadEnv(schema, production))).toContain('TOKEN_ENCRYPTION_KEYS');
    expect(
      problems(() =>
        loadEnv(schema, { ...production, TOKEN_ENCRYPTION_KEYS: DEV_TOKEN_ENCRYPTION_KEYS }),
      ),
    ).toContain('development key');
  });
});

describe('worker public URLs (Phase 6 booking emails)', () => {
  it('defaults to the dev URLs and requires https in production', () => {
    expect(loadEnv(workerEnvSchema, dev)).toMatchObject({
      WEB_PUBLIC_URL: 'http://localhost:5173',
      API_PUBLIC_URL: 'http://localhost:3100',
    });
    const message = problems(() =>
      loadEnv(workerEnvSchema, {
        ...production,
        TOKEN_ENCRYPTION_KEYS: realKeys,
        WEB_PUBLIC_URL: 'http://app.example.com',
      }),
    );
    expect(message).toContain('WEB_PUBLIC_URL');
  });
});
