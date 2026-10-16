import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema } from '../schemas';
import { DEV_SNIPPET_SIGNING_SECRET } from '../snippets';

/** Phase 11 M6: the HMAC keys of shared-availability snippet links. */
const SECRET = 'a-real-snippet-signing-secret-0123456789ab';
const OLD = 'an-older-snippet-signing-secret-0123456789';
const api = {
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6379',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

describe('snippet signing settings', () => {
  it('fall back to the dev key, version 1, outside production', () => {
    const env = loadEnv(apiEnvSchema, api);

    expect(env).toMatchObject({
      SNIPPET_SIGNING_SECRET: DEV_SNIPPET_SIGNING_SECRET,
      SNIPPET_SIGNING_KEY_VERSION: 1,
    });
    expect(env.SNIPPET_SIGNING_SECRET_PREVIOUS).toBeUndefined();
  });

  it('take the active and previous keys during a rotation', () => {
    const env = loadEnv(apiEnvSchema, {
      ...api,
      SNIPPET_SIGNING_SECRET: SECRET,
      SNIPPET_SIGNING_SECRET_PREVIOUS: OLD,
      SNIPPET_SIGNING_KEY_VERSION: '2',
    });

    expect(env).toMatchObject({
      SNIPPET_SIGNING_SECRET: SECRET,
      SNIPPET_SIGNING_SECRET_PREVIOUS: OLD,
      SNIPPET_SIGNING_KEY_VERSION: 2,
    });
  });

  it('refuse a previous key without a raised version', () => {
    expect(() =>
      loadEnv(apiEnvSchema, {
        ...api,
        SNIPPET_SIGNING_SECRET: SECRET,
        SNIPPET_SIGNING_SECRET_PREVIOUS: OLD,
      }),
    ).toThrow(EnvValidationError);
  });

  it('refuse a previous key equal to the active one', () => {
    expect(() =>
      loadEnv(apiEnvSchema, {
        ...api,
        SNIPPET_SIGNING_SECRET: SECRET,
        SNIPPET_SIGNING_SECRET_PREVIOUS: SECRET,
        SNIPPET_SIGNING_KEY_VERSION: '2',
      }),
    ).toThrow(EnvValidationError);
  });

  it('refuse a short key', () => {
    expect(() => loadEnv(apiEnvSchema, { ...api, SNIPPET_SIGNING_SECRET: 'short' })).toThrow(
      EnvValidationError,
    );
  });
});
