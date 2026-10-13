import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, workerEnvSchema } from '../schemas';

/** Phase 10 M4: VAPID keys for Web Push. */
const PUBLIC =
  'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
const PRIVATE = 'tUxbf-Mbg1hGMNJVWaCdzWlIPjeg4OiC6RfTEhHbn7s';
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

describe('VAPID settings', () => {
  it('are optional outside production (push is then off)', () => {
    expect(loadEnv(workerEnvSchema, base).VAPID_PUBLIC_KEY).toBeUndefined();
    expect(loadEnv(apiEnvSchema, api).VAPID_PUBLIC_KEY).toBeUndefined();
  });

  it('the worker takes the full set', () => {
    const env = loadEnv(workerEnvSchema, {
      ...base,
      VAPID_PUBLIC_KEY: PUBLIC,
      VAPID_PRIVATE_KEY: PRIVATE,
      VAPID_SUBJECT: 'mailto:ops@example.com',
    });

    expect(env).toMatchObject({
      VAPID_PUBLIC_KEY: PUBLIC,
      VAPID_PRIVATE_KEY: PRIVATE,
      VAPID_SUBJECT: 'mailto:ops@example.com',
    });
  });

  it('must be set together', () => {
    expect(() => loadEnv(workerEnvSchema, { ...base, VAPID_PUBLIC_KEY: PUBLIC })).toThrow(
      EnvValidationError,
    );
  });

  it('refuses a malformed key or a subject that is neither mailto: nor https:', () => {
    const load = (overrides: Record<string, string>) => () =>
      loadEnv(workerEnvSchema, {
        ...base,
        VAPID_PUBLIC_KEY: PUBLIC,
        VAPID_PRIVATE_KEY: PRIVATE,
        VAPID_SUBJECT: 'mailto:ops@example.com',
        ...overrides,
      });

    expect(load({ VAPID_PUBLIC_KEY: 'not a key' })).toThrow(EnvValidationError);
    expect(load({ VAPID_SUBJECT: 'http://example.com' })).toThrow(EnvValidationError);
    expect(load({ VAPID_SUBJECT: 'https://example.com' })).not.toThrow();
  });

  it('the API only needs (and only gets) the public key', () => {
    expect(loadEnv(apiEnvSchema, { ...api, VAPID_PUBLIC_KEY: PUBLIC }).VAPID_PUBLIC_KEY).toBe(
      PUBLIC,
    );
  });
});
