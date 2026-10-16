import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, workerEnvSchema } from '../schemas';

const devApiSource = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

const productionApiSource = {
  ...devApiSource,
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
  // A throwaway production keyring (never the dev key).
  TOKEN_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
};

const google = {
  GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'google-secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:3100/api/v1/auth/google/callback',
};

const workerSource = {
  DATABASE_URL: devApiSource.DATABASE_URL,
  REDIS_URL: devApiSource.REDIS_URL,
};

function issueKeys(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues.map(({ key }) => key).sort();
    throw error;
  }
  throw new Error('expected loadEnv to throw');
}

describe('apiEnvSchema — auth, Google and media vars', () => {
  it('applies development defaults and leaves optional integrations unset', () => {
    // Act
    const env = loadEnv(apiEnvSchema, devApiSource);

    // Assert
    expect(env.SESSION_COOKIE_NAME).toBe('sid');
    expect(env.SESSION_IDLE_DAYS).toBe(14);
    expect(env.SESSION_ABSOLUTE_DAYS).toBe(30);
    expect(env.ARGON2_MEMORY_KIB).toBe(19_456);
    expect(env.CSRF_SECRET).toBeUndefined();
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.STORAGE_ENDPOINT).toBeUndefined();
    expect(env.STORAGE_REGION).toBe('auto');
    expect(env.STORAGE_AVATAR_PREFIX).toBe('avatars');
  });

  it('treats empty values (KEY= in .env) as unset', () => {
    const env = loadEnv(apiEnvSchema, {
      ...devApiSource,
      CSRF_SECRET: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: ' ',
      STORAGE_ENDPOINT: '',
      STORAGE_BUCKET: '',
      STORAGE_ACCESS_KEY_ID: '',
      STORAGE_SECRET_ACCESS_KEY: '',
    });

    expect(env.CSRF_SECRET).toBeUndefined();
    expect(env.GOOGLE_CLIENT_SECRET).toBeUndefined();
    expect(env.STORAGE_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it('accepts a complete Google configuration', () => {
    const env = loadEnv(apiEnvSchema, { ...devApiSource, ...google });

    expect(env.GOOGLE_CLIENT_ID).toBe(google.GOOGLE_CLIENT_ID);
    expect(env.GOOGLE_REDIRECT_URI).toBe(google.GOOGLE_REDIRECT_URI);
  });

  it.each([
    ['only the client id', { GOOGLE_CLIENT_ID: google.GOOGLE_CLIENT_ID }, ['GOOGLE_CLIENT_SECRET']],
    [
      'only the client secret',
      { GOOGLE_CLIENT_SECRET: google.GOOGLE_CLIENT_SECRET },
      ['GOOGLE_CLIENT_ID'],
    ],
  ])('rejects Google with %s (both or neither)', (_label, vars, expected) => {
    expect(issueKeys(() => loadEnv(apiEnvSchema, { ...devApiSource, ...vars }))).toEqual(expected);
  });

  it('requires GOOGLE_REDIRECT_URI once Google is enabled', () => {
    const { GOOGLE_REDIRECT_URI: _omitted, ...credentials } = google;

    expect(issueKeys(() => loadEnv(apiEnvSchema, { ...devApiSource, ...credentials }))).toEqual([
      'GOOGLE_REDIRECT_URI',
    ]);
  });

  it('rejects SESSION_ABSOLUTE_DAYS shorter than SESSION_IDLE_DAYS', () => {
    const source = { ...devApiSource, SESSION_IDLE_DAYS: '14', SESSION_ABSOLUTE_DAYS: '7' };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['SESSION_ABSOLUTE_DAYS']);
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects SESSION_IDLE_DAYS=%s', (days) => {
    const source = { ...devApiSource, SESSION_IDLE_DAYS: days };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toContain('SESSION_IDLE_DAYS');
  });

  it.each(['has space', 'semi;colon', 'a=b'])('rejects cookie name %j', (name) => {
    const source = { ...devApiSource, SESSION_COOKIE_NAME: name };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['SESSION_COOKIE_NAME']);
  });

  it('rejects a CSRF_SECRET shorter than 32 characters', () => {
    const source = { ...devApiSource, CSRF_SECRET: 'x'.repeat(31) };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['CSRF_SECRET']);
  });

  it('rejects partial storage settings (all or none)', () => {
    const source = { ...devApiSource, STORAGE_BUCKET: 'schedulr' };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual([
      'STORAGE_ACCESS_KEY_ID',
      'STORAGE_ENDPOINT',
      'STORAGE_SECRET_ACCESS_KEY',
    ]);
  });

  it('rejects an avatar prefix that could escape its folder', () => {
    const source = { ...devApiSource, STORAGE_AVATAR_PREFIX: '../avatars' };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['STORAGE_AVATAR_PREFIX']);
  });

  it('rejects ARGON2_MEMORY_KIB below the 1 MiB floor', () => {
    const source = { ...devApiSource, ARGON2_MEMORY_KIB: '512' };

    expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['ARGON2_MEMORY_KIB']);
  });

  describe('in production', () => {
    it('accepts a complete production configuration', () => {
      const env = loadEnv(apiEnvSchema, {
        ...productionApiSource,
        ...google,
        GOOGLE_REDIRECT_URI: 'https://api.example.com/api/v1/auth/google/callback',
      });

      expect(env.SESSION_COOKIE_NAME).toBe('__Host-sid');
    });

    it('requires a __Host- cookie name and a CSRF secret', () => {
      const { CSRF_SECRET: _omitted, ...source } = productionApiSource;

      expect(
        issueKeys(() => loadEnv(apiEnvSchema, { ...source, SESSION_COOKIE_NAME: 'sid' })),
      ).toEqual(['CSRF_SECRET', 'SESSION_COOKIE_NAME']);
    });

    it('requires TRUST_PROXY to be set explicitly (hop count in front of the API)', () => {
      const { TRUST_PROXY: _omitted, ...source } = productionApiSource;

      expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['TRUST_PROXY']);
    });

    it('accepts TRUST_PROXY=0 for a directly exposed API', () => {
      expect(loadEnv(apiEnvSchema, { ...productionApiSource, TRUST_PROXY: '0' }).TRUST_PROXY).toBe(
        0,
      );
    });

    it('requires the storage bucket', () => {
      const {
        STORAGE_ENDPOINT: _endpoint,
        STORAGE_BUCKET: _bucket,
        STORAGE_ACCESS_KEY_ID: _id,
        STORAGE_SECRET_ACCESS_KEY: _secret,
        ...source
      } = productionApiSource;

      expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual([
        'STORAGE_ACCESS_KEY_ID',
        'STORAGE_BUCKET',
        'STORAGE_ENDPOINT',
        'STORAGE_SECRET_ACCESS_KEY',
      ]);
    });

    it('requires an https Google redirect URI', () => {
      const source = { ...productionApiSource, ...google };

      expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['GOOGLE_REDIRECT_URI']);
    });

    it('rejects argon2 memory below the OWASP baseline', () => {
      const source = { ...productionApiSource, ARGON2_MEMORY_KIB: '8192' };

      expect(issueKeys(() => loadEnv(apiEnvSchema, source))).toEqual(['ARGON2_MEMORY_KIB']);
    });
  });
});

describe('workerEnvSchema — email vars (Phase 7)', () => {
  const production = {
    ...workerSource,
    NODE_ENV: 'production',
    TOKEN_ENCRYPTION_KEYS: productionApiSource.TOKEN_ENCRYPTION_KEYS,
    WEB_PUBLIC_URL: 'https://app.example.com',
    API_PUBLIC_URL: 'https://api.example.com',
  };

  it('defaults to the dev sender and the dev unsubscribe secret', () => {
    const env = loadEnv(workerEnvSchema, workerSource);

    expect(env).toMatchObject({
      EMAIL_DEFAULT_DOMAIN: 'localhost',
      EMAIL_FROM_LOCAL_PART: 'notifications',
      EMAIL_FROM_NAME: 'Schedulr',
    });
    expect(env.EMAIL_UNSUBSCRIBE_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it('rejects a localhost sender and a missing unsubscribe secret in production', () => {
    expect(issueKeys(() => loadEnv(workerEnvSchema, production)).sort()).toEqual([
      'EMAIL_DEFAULT_DOMAIN',
      'EMAIL_UNSUBSCRIBE_SECRET',
    ]);
  });

  it('accepts a real sender in production', () => {
    const source = {
      ...production,
      EMAIL_DEFAULT_DOMAIN: 'acme.io',
      EMAIL_UNSUBSCRIBE_SECRET: 'u'.repeat(32),
    };

    expect(loadEnv(workerEnvSchema, source).EMAIL_DEFAULT_DOMAIN).toBe('acme.io');
  });

  it.each(['bad local', 'a@b'])('rejects EMAIL_FROM_LOCAL_PART=%j', (local) => {
    expect(
      issueKeys(() => loadEnv(workerEnvSchema, { ...workerSource, EMAIL_FROM_LOCAL_PART: local })),
    ).toEqual(['EMAIL_FROM_LOCAL_PART']);
  });
});
