import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema } from '../schemas';

const source = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};

describe('public slots env (Phase 4)', () => {
  it('defaults to a 60-second cache and 60 requests per minute', () => {
    const env = loadEnv(apiEnvSchema, source);

    expect(env.SLOTS_CACHE_TTL_SEC).toBe(60);
    expect(env.PUBLIC_SLOTS_RATE_LIMIT_PER_MIN).toBe(60);
  });

  it('reads overrides and rejects a zero TTL', () => {
    const env = loadEnv(apiEnvSchema, {
      ...source,
      SLOTS_CACHE_TTL_SEC: '30',
      PUBLIC_SLOTS_RATE_LIMIT_PER_MIN: '5',
    });

    expect([env.SLOTS_CACHE_TTL_SEC, env.PUBLIC_SLOTS_RATE_LIMIT_PER_MIN]).toEqual([30, 5]);
    expect(() => loadEnv(apiEnvSchema, { ...source, SLOTS_CACHE_TTL_SEC: '0' })).toThrow(
      EnvValidationError,
    );
  });
});
