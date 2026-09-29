import { describe, expect, it } from 'vitest';

import { apiEnvSchema, loadEnv } from '@scheduler/shared/env';

import { selectMedia } from '../app-services';

import { silentLogger, testEnv } from './helpers';

describe('media selection', () => {
  it('uses Cloudinary when credentials are set', () => {
    const env = testEnv({
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: 'k',
      CLOUDINARY_API_SECRET: 's',
    });

    expect(selectMedia(env, silentLogger).deliveryUrl('a/b', 1)).toContain(
      'res.cloudinary.com/demo',
    );
  });

  it('falls back to FakeMedia in development without credentials', () => {
    expect(selectMedia(testEnv(), silentLogger).deliveryUrl('a/b', 1)).toContain('fake.invalid');
  });

  it('refuses production without credentials (env validation)', () => {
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
    ).toThrow(/CLOUDINARY/);
  });
});
