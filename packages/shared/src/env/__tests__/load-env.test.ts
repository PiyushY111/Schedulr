import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, testEnvSchema, workerEnvSchema } from '../schemas';

const validApiSource = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3000',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

const productionSource = {
  ...validApiSource,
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

function captureError(fn: () => unknown): EnvValidationError {
  try {
    fn();
  } catch (error) {
    if (error instanceof EnvValidationError) return error;
    throw error;
  }
  throw new Error('expected loadEnv to throw');
}

describe('loadEnv', () => {
  it('returns a typed, frozen object with defaults applied', () => {
    // Act
    const env = loadEnv(apiEnvSchema, validApiSource);

    // Assert
    expect(env.API_PORT).toBe(3100);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.BULL_BOARD_ENABLED).toBe(false);
    expect(env.SHUTDOWN_TIMEOUT_MS).toBe(10_000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173']);
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('drops keys the schema does not declare', () => {
    const env = loadEnv(apiEnvSchema, { ...validApiSource, UNRELATED_SECRET: 'x' });

    expect(env).not.toHaveProperty('UNRELATED_SECRET');
  });

  it('names a missing required key as Required', () => {
    const { DATABASE_URL: _omitted, ...source } = validApiSource;

    const error = captureError(() => loadEnv(apiEnvSchema, source));

    expect(error.issues).toContainEqual({ key: 'DATABASE_URL', message: 'Required' });
    expect(error.message).toContain('DATABASE_URL: Required');
  });

  it('lists every invalid key in a single error', () => {
    const source = {
      ...validApiSource,
      API_PORT: 'abc',
      REDIS_URL: 'not-a-url',
      LOG_LEVEL: 'loud',
    };

    const error = captureError(() => loadEnv(apiEnvSchema, source));

    expect(error.issues.map((issue) => issue.key).sort()).toEqual([
      'API_PORT',
      'LOG_LEVEL',
      'REDIS_URL',
    ]);
    expect(error.message.startsWith('Invalid environment:\n  - ')).toBe(true);
  });

  it.each(['abc', '0', '70000', '3000.5'])('rejects API_PORT=%s', (port) => {
    const error = captureError(() => loadEnv(apiEnvSchema, { ...validApiSource, API_PORT: port }));

    expect(error.issues.map((issue) => issue.key)).toEqual(['API_PORT']);
  });

  it('coerces a valid port string to a number', () => {
    const env = loadEnv(apiEnvSchema, { ...validApiSource, API_PORT: '3001' });

    expect(env.API_PORT).toBe(3001);
  });

  it.each([
    ['false', false],
    ['FALSE', false],
    ['0', false],
    ['true', true],
    ['True', true],
    ['1', true],
  ])('parses BULL_BOARD_ENABLED=%s as %s (z.coerce.boolean trap)', (raw, expected) => {
    const env = loadEnv(apiEnvSchema, { ...validApiSource, BULL_BOARD_ENABLED: raw });

    expect(env.BULL_BOARD_ENABLED).toBe(expected);
  });

  it('rejects a boolean that is not true/false/1/0', () => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, { ...validApiSource, BULL_BOARD_ENABLED: 'yes' }),
    );

    expect(error.issues.map((issue) => issue.key)).toEqual(['BULL_BOARD_ENABLED']);
  });

  it('splits CORS_ORIGINS, trims, drops empties and trailing slashes', () => {
    const env = loadEnv(apiEnvSchema, {
      ...validApiSource,
      CORS_ORIGINS: 'http://a.com, http://b.com/,',
    });

    expect(env.CORS_ORIGINS).toEqual(['http://a.com', 'http://b.com']);
  });

  it.each(['http://a.com,not a url', '', ' , '])('rejects CORS_ORIGINS=%j', (origins) => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, { ...validApiSource, CORS_ORIGINS: origins }),
    );

    expect(error.issues[0]?.key).toMatch(/^CORS_ORIGINS/);
  });

  it('rejects database and redis URLs with the wrong protocol', () => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, {
        ...validApiSource,
        DATABASE_URL: 'mysql://localhost/db',
        REDIS_URL: 'http://localhost:6390',
      }),
    );

    expect(error.issues.map((issue) => issue.key).sort()).toEqual(['DATABASE_URL', 'REDIS_URL']);
  });

  it('accepts a valid production configuration', () => {
    const env = loadEnv(apiEnvSchema, productionSource);

    expect(env.NODE_ENV).toBe('production');
  });

  it('rejects http URLs in production', () => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, {
        ...productionSource,
        API_PUBLIC_URL: 'http://api.example.com',
        CORS_ORIGINS: 'https://app.example.com,http://other.example.com',
      }),
    );

    expect(error.issues.map((issue) => issue.key).sort()).toEqual([
      'API_PUBLIC_URL',
      'CORS_ORIGINS',
    ]);
  });

  it('allows Bull Board in production (it sits behind the owner session)', () => {
    const env = loadEnv(apiEnvSchema, { ...productionSource, BULL_BOARD_ENABLED: 'true' });

    expect(env.BULL_BOARD_ENABLED).toBe(true);
  });

  it('rejects an unknown NODE_ENV', () => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, { ...validApiSource, NODE_ENV: 'staging' }),
    );

    expect(error.issues.map((issue) => issue.key)).toEqual(['NODE_ENV']);
  });

  it('applies worker defaults', () => {
    const env = loadEnv(workerEnvSchema, {
      DATABASE_URL: validApiSource.DATABASE_URL,
      REDIS_URL: validApiSource.REDIS_URL,
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.WORKER_CONCURRENCY).toBe(5);
    expect(env.SHUTDOWN_TIMEOUT_MS).toBe(10_000);
  });

  it('reports root-level problems under (root)', () => {
    const schema = z.object({ A: z.string() }).refine(() => false, { message: 'broken' });

    const error = captureError(() => loadEnv(schema, { A: 'x' }));

    expect(error.issues).toEqual([{ key: '(root)', message: 'broken' }]);
  });
});

describe('testEnvSchema', () => {
  it('has no overrides by default', () => {
    expect(loadEnv(testEnvSchema, {})).toEqual({});
  });

  it('accepts explicit test database and redis URLs', () => {
    const env = loadEnv(testEnvSchema, {
      TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/t',
      TEST_REDIS_URL: 'redis://localhost:6390/3',
    });

    expect(env.TEST_DATABASE_URL).toBe('postgresql://u:p@localhost:5432/t');
    expect(env.TEST_REDIS_URL).toBe('redis://localhost:6390/3');
  });

  it('rejects malformed overrides', () => {
    const error = captureError(() => loadEnv(testEnvSchema, { TEST_REDIS_URL: 'localhost:6390' }));

    expect(error.issues.map((issue) => issue.key)).toEqual(['TEST_REDIS_URL']);
  });
});

describe('EMBED_PUBLIC_URL (Phase 12: the embed site, whose bot checks the API accepts)', () => {
  it('is optional, and read when set', () => {
    expect(loadEnv(apiEnvSchema, validApiSource).EMBED_PUBLIC_URL).toBeUndefined();
    expect(
      loadEnv(apiEnvSchema, { ...validApiSource, EMBED_PUBLIC_URL: 'http://localhost:5174' })
        .EMBED_PUBLIC_URL,
    ).toBe('http://localhost:5174');
  });

  it('must use https in production', () => {
    const error = captureError(() =>
      loadEnv(apiEnvSchema, { ...productionSource, EMBED_PUBLIC_URL: 'http://embed.example.com' }),
    );

    expect(error.message).toContain('EMBED_PUBLIC_URL');
    expect(
      loadEnv(apiEnvSchema, { ...productionSource, EMBED_PUBLIC_URL: 'https://embed.example.com' })
        .EMBED_PUBLIC_URL,
    ).toBe('https://embed.example.com');
  });
});
