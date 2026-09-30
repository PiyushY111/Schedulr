import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, workerEnvSchema } from '../schemas';

const base = {
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6390',
};
const api = {
  ...base,
  NODE_ENV: 'development',
  API_PUBLIC_URL: 'http://localhost:3100',
  WEB_PUBLIC_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173',
};
const issues = (run: () => unknown) => {
  try {
    run();
    return [];
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    return error.issues.map((issue) => issue.key);
  }
};

describe('calendar env (Phase 5)', () => {
  it('defaults to Google, a 90-day import every 10 minutes, stale after 20', () => {
    const env = loadEnv(apiEnvSchema, api);

    expect(env).toMatchObject({
      CALENDAR_PROVIDER: 'google',
      BUSY_IMPORT_DAYS: 90,
      BUSY_REFRESH_INTERVAL_MIN: 10,
      BUSY_STALE_AFTER_MIN: 20,
      BUSY_IMPORT_MAX_EVENTS: 10_000,
    });
    expect(loadEnv(workerEnvSchema, { ...base, CALENDAR_PROVIDER: 'fake' }).CALENDAR_PROVIDER).toBe(
      'fake',
    );
  });

  it('refuses the fake calendar and an http callback in production', () => {
    const production = {
      ...api,
      NODE_ENV: 'production',
      CALENDAR_PROVIDER: 'fake',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://api.example.com/api/v1/integrations/google/callback',
    };

    const paths = issues(() => loadEnv(apiEnvSchema, production));

    expect(paths).toEqual(
      expect.arrayContaining(['CALENDAR_PROVIDER', 'GOOGLE_OAUTH_REDIRECT_URI']),
    );
    expect(
      issues(() =>
        loadEnv(workerEnvSchema, { ...base, NODE_ENV: 'production', CALENDAR_PROVIDER: 'fake' }),
      ),
    ).toContain('CALENDAR_PROVIDER');
  });
});
