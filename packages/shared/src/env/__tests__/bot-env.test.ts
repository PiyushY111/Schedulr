import { describe, expect, it } from 'vitest';

import { DEV_SIGNING_SECRET } from '../bot';
import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema } from '../schemas';

const devSource = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

const productionSource = {
  ...devSource,
  NODE_ENV: 'production',
  API_PUBLIC_URL: 'https://api.example.com',
  WEB_PUBLIC_URL: 'https://app.example.com',
  CORS_ORIGINS: 'https://app.example.com',
  SESSION_COOKIE_NAME: '__Host-sid',
  CSRF_SECRET: 'x'.repeat(32),
  EMAIL_UNSUBSCRIBE_SECRET: 'u'.repeat(32),
  TRUST_PROXY: '1',
  STORAGE_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  STORAGE_BUCKET: 'schedulr',
  STORAGE_ACCESS_KEY_ID: 'key-id',
  STORAGE_SECRET_ACCESS_KEY: 'key-secret',
  TOKEN_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
  SNIPPET_SIGNING_SECRET: 'n'.repeat(32),
};

const turnstile = {
  TURNSTILE_SITE_KEY: '0x4AAAAAAA-site',
  TURNSTILE_SECRET_KEY: '0x4AAAAAAA-secret',
  SIGNING_SECRET: 's'.repeat(32),
};

function issueKeys(source: Record<string, string>): string[] {
  try {
    loadEnv(apiEnvSchema, source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues.map(({ key }) => key).sort();
    throw error;
  }
  throw new Error('expected loadEnv to throw');
}

describe('bot protection env (Phase 8 M2)', () => {
  it('is off by default outside production, with a dev signing secret', () => {
    const env = loadEnv(apiEnvSchema, devSource);

    expect(env.BOT_PROTECTION_ENABLED).toBe(false);
    expect(env.SIGNING_SECRET).toBe(DEV_SIGNING_SECRET);
    expect(env.TURNSTILE_SITE_KEY).toBeUndefined();
  });

  it('can be switched on in development without Turnstile keys (honeypot + timing only)', () => {
    const env = loadEnv(apiEnvSchema, { ...devSource, BOT_PROTECTION_ENABLED: 'true' });

    expect(env.BOT_PROTECTION_ENABLED).toBe(true);
  });

  it('wants both Turnstile keys or neither', () => {
    expect(issueKeys({ ...devSource, TURNSTILE_SITE_KEY: 'site' })).toEqual([
      'TURNSTILE_SECRET_KEY',
    ]);
  });

  it('is on by default in production and needs both keys and a signing secret', () => {
    expect(issueKeys(productionSource)).toEqual([
      'SIGNING_SECRET',
      'TURNSTILE_SECRET_KEY',
      'TURNSTILE_SITE_KEY',
    ]);

    const env = loadEnv(apiEnvSchema, { ...productionSource, ...turnstile });
    expect(env.BOT_PROTECTION_ENABLED).toBe(true);
    expect(env.SIGNING_SECRET).toBe('s'.repeat(32));
  });

  it('can be switched off in production during an incident (keys then optional)', () => {
    const env = loadEnv(apiEnvSchema, {
      ...productionSource,
      SIGNING_SECRET: 's'.repeat(32),
      BOT_PROTECTION_ENABLED: 'false',
    });

    expect(env.BOT_PROTECTION_ENABLED).toBe(false);
  });

  it('refuses Cloudflare test secrets in production', () => {
    expect(
      issueKeys({
        ...productionSource,
        ...turnstile,
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      }),
    ).toEqual(['TURNSTILE_SECRET_KEY']);
  });

  it('rejects a short signing secret', () => {
    expect(issueKeys({ ...devSource, SIGNING_SECRET: 'short' })).toEqual(['SIGNING_SECRET']);
  });
});
