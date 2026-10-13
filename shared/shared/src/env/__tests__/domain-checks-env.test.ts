import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../load-env';
import { apiEnvSchema, mailerEnvSchema } from '../schemas';

/** Phase 10 M9: resolvers for DNS checks and blocklists; the mailer identity for the API's records. */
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

describe('domain check settings', () => {
  it('check DNS through two public resolvers by default, with no DNSBL resolver or DQS key', () => {
    const env = loadEnv(mailerEnvSchema, base);

    expect(env.DNS_CHECK_SERVERS).toEqual(['1.1.1.1', '8.8.8.8']);
    expect(env.DNSBL_RESOLVER).toBeUndefined();
    expect(env.SPAMHAUS_DQS_KEY).toBeUndefined();
  });

  it('take a list of resolver IPs, a DNSBL resolver and a DQS key', () => {
    const env = loadEnv(mailerEnvSchema, {
      ...base,
      DNS_CHECK_SERVERS: ' 9.9.9.9, 2620:fe::fe ,1.1.1.1',
      DNSBL_RESOLVER: '10.0.0.53',
      SPAMHAUS_DQS_KEY: 'abcdef0123456789abcdef0123',
    });

    expect(env.DNS_CHECK_SERVERS).toEqual(['9.9.9.9', '2620:fe::fe', '1.1.1.1']);
    expect(env.DNSBL_RESOLVER).toBe('10.0.0.53');
    expect(env.SPAMHAUS_DQS_KEY).toBe('abcdef0123456789abcdef0123');
  });

  it('refuse a host name or a single resolver (rotation needs two to agree)', () => {
    for (const value of ['dns.google,1.1.1.1', '1.1.1.1']) {
      expect(() => loadEnv(mailerEnvSchema, { ...base, DNS_CHECK_SERVERS: value })).toThrow(
        EnvValidationError,
      );
    }
    expect(() => loadEnv(mailerEnvSchema, { ...base, SPAMHAUS_DQS_KEY: 'has.dots' })).toThrow(
      EnvValidationError,
    );
  });

  it('give the API the mailer identity it prints DNS records for (optional)', () => {
    expect(loadEnv(apiEnvSchema, api)).toMatchObject({ MAILER_HELO_HOSTNAME: 'localhost' });
    expect(loadEnv(apiEnvSchema, api).MAILER_PUBLIC_IP).toBeUndefined();
    expect(
      loadEnv(apiEnvSchema, {
        ...api,
        MAILER_PUBLIC_IP: '203.0.113.10',
        MAILER_HELO_HOSTNAME: 'mail.example.com',
      }),
    ).toMatchObject({ MAILER_PUBLIC_IP: '203.0.113.10', MAILER_HELO_HOSTNAME: 'mail.example.com' });
  });
});
