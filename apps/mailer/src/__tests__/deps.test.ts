import { describe, expect, inject, it } from 'vitest';

import { loadEnv, mailerEnvSchema } from '@scheduler/shared/env';

import { buildMailerDeps } from '../deps';
import { SmtpSession } from '../outbound/smtp-session';

describe('buildMailerDeps', () => {
  it('connects, starts the worker and the bounce listener, and shuts down in order', async () => {
    const env = loadEnv(mailerEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
      MAILER_INBOUND_PORT: '25251',
      MAIL_DELIVERY_MODE: 'direct',
    });
    const deps = buildMailerDeps(env);

    await deps.connect(5_000);
    const worker = deps.startWorker();
    const port = await deps.startListener();

    expect(worker.name).toBe('email-delivery');
    expect(port).toBe(25251);
    const session = await SmtpSession.open({
      host: '127.0.0.1',
      port,
      secure: false,
      starttls: 'none',
      heloName: 'probe',
    });
    expect(
      await session.send({ from: '', to: 'nobody@bounce.localhost' }, Buffer.from('x\r\n')),
    ).toMatchObject({ code: 550 });
    session.quit();

    const closers = deps.closers();
    expect(closers.map((closer) => closer.name)).toEqual([
      'bounce-listener',
      'worker',
      'domain-worker',
      'queue',
      'domain-queue',
      'smtp-pool',
      'dkim-keys',
      'redis',
      'prisma',
    ]);
    for (const closer of closers) await closer.close();
  });

  it('builds the relay transport in relay mode', () => {
    const deps = buildMailerDeps(
      loadEnv(mailerEnvSchema, {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_URL: inject('databaseUrl'),
        REDIS_URL: inject('redisUrl'),
      }),
    );

    expect(deps.env.MAIL_DELIVERY_MODE).toBe('relay');
    deps.redisWorker.disconnect();
    deps.redisProducer.disconnect();
  });
});
