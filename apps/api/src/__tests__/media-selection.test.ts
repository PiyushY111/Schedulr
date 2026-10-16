import { describe, expect, it } from 'vitest';

import { apiEnvSchema, loadEnv } from '@scheduler/shared/env';

import { selectMedia } from '../app-services';

import { silentLogger, testEnv } from './helpers';

describe('media selection', () => {
  it('uses the S3-compatible bucket when it is configured', () => {
    const env = testEnv({
      STORAGE_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      STORAGE_BUCKET: 'schedulr',
      STORAGE_ACCESS_KEY_ID: 'id',
      STORAGE_SECRET_ACCESS_KEY: 'secret',
    });

    expect(selectMedia(env, silentLogger)).not.toHaveProperty('files');
  });

  it('falls back to in-memory storage in development without a bucket', () => {
    expect(selectMedia(testEnv(), silentLogger)).toHaveProperty('files');
  });

  it('refuses production without a bucket (env validation)', () => {
    expect(() =>
      loadEnv(apiEnvSchema, {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6390',
        API_PUBLIC_URL: 'https://api.example.com',
        WEB_PUBLIC_URL: 'https://app.example.com',
        CORS_ORIGINS: 'https://app.example.com',
        SESSION_COOKIE_NAME: '__Host-sid',
        CSRF_SECRET: 'x'.repeat(32),
        TRUST_PROXY: '1',
      }),
    ).toThrow(/STORAGE_/);
  });
});
