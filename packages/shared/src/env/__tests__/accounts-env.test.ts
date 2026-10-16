import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema } from '../schemas';

/** Multi-user (2026-10-16): who may sign up, and who is the operator. */
const source = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

describe('account settings', () => {
  it('opens sign-up and names no admin by default', () => {
    const env = loadEnv(apiEnvSchema, source);

    expect(env.SIGNUP_MODE).toBe('open');
    expect(env.ADMIN_EMAILS).toEqual([]);
  });

  it('reads admin emails as a lower-cased, trimmed list', () => {
    const env = loadEnv(apiEnvSchema, {
      ...source,
      ADMIN_EMAILS: ' Piyush@Example.com , ops@example.com,',
      SIGNUP_MODE: 'closed',
    });

    expect(env.ADMIN_EMAILS).toEqual(['piyush@example.com', 'ops@example.com']);
    expect(env.SIGNUP_MODE).toBe('closed');
  });

  it('rejects an unknown sign-up mode and a malformed admin email', () => {
    expect(() => loadEnv(apiEnvSchema, { ...source, SIGNUP_MODE: 'maybe' })).toThrow(
      EnvValidationError,
    );
    expect(() => loadEnv(apiEnvSchema, { ...source, ADMIN_EMAILS: 'not-an-email' })).toThrow(
      EnvValidationError,
    );
  });
});
