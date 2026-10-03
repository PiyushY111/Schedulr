import { describe, expect, it } from 'vitest';

import { DEV_EMAIL_UNSUBSCRIBE_SECRET, DEV_EMAIL_VERP_SECRET } from '../email';
import { EnvValidationError, loadEnv } from '../load-env';
import { mailerEnvSchema } from '../schemas';

const base = {
  DATABASE_URL: 'postgresql://scheduler:scheduler@localhost:5432/scheduler',
  REDIS_URL: 'redis://localhost:6379',
};
const SECRET_A = 'a'.repeat(32);
const SECRET_B = 'b'.repeat(32);

describe('mailerEnvSchema', () => {
  it('defaults to relay mode into Mailpit with dev secrets', () => {
    const env = loadEnv(mailerEnvSchema, base);

    expect(env).toMatchObject({
      MAIL_DELIVERY_MODE: 'relay',
      SMTP_RELAY_HOST: 'localhost',
      SMTP_RELAY_PORT: 1025,
      SMTP_RELAY_SECURE: false,
      MAILER_INBOUND_PORT: 2525,
      MAILER_MAX_CONN_PER_HOST: 2,
      DKIM_ED25519_ENABLED: false,
      EMAIL_FROM_NAME: 'Scheduler',
      EMAIL_DEFAULT_DOMAIN: 'localhost',
      EMAIL_UNSUBSCRIBE_SECRET: DEV_EMAIL_UNSUBSCRIBE_SECRET,
      EMAIL_VERP_SECRET: DEV_EMAIL_VERP_SECRET,
    });
  });

  it('requires secrets, a real domain and https in production', () => {
    const load = () =>
      loadEnv(mailerEnvSchema, {
        ...base,
        NODE_ENV: 'production',
        TOKEN_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
      });

    expect(load).toThrow(EnvValidationError);
    try {
      load();
    } catch (error) {
      const paths = (error as EnvValidationError).issues.map((issue) => issue.key);
      expect(paths).toEqual(
        expect.arrayContaining([
          'EMAIL_UNSUBSCRIBE_SECRET',
          'EMAIL_VERP_SECRET',
          'EMAIL_DEFAULT_DOMAIN',
          'API_PUBLIC_URL',
        ]),
      );
    }
  });

  it('accepts a complete production config', () => {
    const env = loadEnv(mailerEnvSchema, {
      ...base,
      NODE_ENV: 'production',
      TOKEN_ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
      EMAIL_UNSUBSCRIBE_SECRET: SECRET_A,
      EMAIL_VERP_SECRET: SECRET_B,
      EMAIL_DEFAULT_DOMAIN: 'Example.com',
      API_PUBLIC_URL: 'https://api.example.com',
      MAIL_DELIVERY_MODE: 'direct',
      MAILER_HELO_HOSTNAME: 'mail.example.com',
    });

    expect(env).toMatchObject({ EMAIL_DEFAULT_DOMAIN: 'example.com', EMAIL_VERP_SECRET: SECRET_B });
  });

  it('rejects short secrets', () => {
    expect(() => loadEnv(mailerEnvSchema, { ...base, EMAIL_VERP_SECRET: 'short' })).toThrow(
      EnvValidationError,
    );
  });
});
