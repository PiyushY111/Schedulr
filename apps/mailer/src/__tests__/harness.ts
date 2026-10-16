import { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import type { EmailStore } from '@scheduler/email-engine';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { TokenCipher } from '@scheduler/shared/crypto';
import { startFakeSmtp, truncateAll } from '@scheduler/testing';
import type { FakeSmtp, FakeSmtpOptions } from '@scheduler/testing';

import { rsaKeyPair } from '../dkim/__tests__/test-keys';
import type { TestKeyPair } from '../dkim/__tests__/test-keys';
import { createDkimKeyCache, dkimKeyAad } from '../dkim/key-cache';
import { createDeliver } from '../outbound/deliver';
import type { DeliverConfig } from '../outbound/deliver';
import type { ResolveMx } from '../outbound/mx-resolver';
import { createSendLock } from '../outbound/send-lock';
import { createSmtpPool } from '../outbound/smtp-pool';
import type { SmtpPool } from '../outbound/smtp-pool';
import { createDirectTransport } from '../outbound/transport';
import { createMailerRepository } from '../repository';
import { createDomainThrottle } from '../throttle/domain-throttle';
import { DEFAULT_RATES } from '../throttle/groups';
import { createWarmupCounter } from '../throttle/warmup-counter';

export const DOMAIN = 'example.com';
export const SELECTOR = 's2026a';
export const VERP_SECRET = 'v'.repeat(32);
/** Dev keyring (packages/shared crypto): fine for tests. */
const DEV_KEYS = '1:ZGV2LW9ubHktdG9rZW4ta2V5LW5ldmVyLWluLXByb2Q=';

export interface MailerHarness {
  prisma: PrismaClient;
  redis: Redis;
  store: EmailStore;
  cipher: TokenCipher;
  key: TestKeyPair;
  now: number;
  smtp: FakeSmtp;
  pools: SmtpPool[];
  /** Starts the fake MX (every recipient domain resolves to it). */
  startSmtp(options?: FakeSmtpOptions): Promise<FakeSmtp>;
  /** A deliver function wired to the fake MX. */
  deliver(config?: Partial<DeliverConfig>, resolveMx?: ResolveMx): ReturnType<typeof createDeliver>;
}

export function useMailerHarness(): MailerHarness {
  const h = { pools: [] } as unknown as MailerHarness;
  const servers: FakeSmtp[] = [];

  beforeAll(() => {
    h.prisma = createPrismaClient({ url: inject('databaseUrl') });
    h.redis = new Redis(inject('redisUrl'));
    h.store = createPrismaEmailStore(h.prisma);
    h.cipher = createTokenCipher(parseKeyring(DEV_KEYS, 1));
    h.key = rsaKeyPair();
  });

  afterAll(async () => {
    await h.redis.quit();
    await h.prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(h.prisma);
    await h.redis.flushdb();
    h.now = Date.UTC(2026, 9, 4, 10);
    const domain = await h.prisma.emailDomain.create({
      data: {
        domain: DOMAIN,
        returnPathDomain: `bounce.${DOMAIN}`,
        dkimSelector: SELECTOR,
        encryptedDkimKey: 'pending',
        dkimPublicKey: h.key.publicKey,
        isDefault: true,
      },
    });
    await h.prisma.emailDomain.update({
      where: { id: domain.id },
      data: {
        encryptedDkimKey: h.cipher.encrypt(h.key.privateKey, dkimKeyAad(domain.id, SELECTOR)),
      },
    });
  });

  afterEach(async () => {
    for (const pool of h.pools.splice(0)) pool.close();
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  h.startSmtp = async (options) => {
    h.smtp = await startFakeSmtp(options);
    servers.push(h.smtp);
    return h.smtp;
  };

  h.deliver = (config = {}, resolveMx) => {
    const pool = createSmtpPool({ maxPerHost: 2, idleMs: 500 });
    h.pools.push(pool);
    const repository = createMailerRepository(h.prisma);
    const clock = { now: () => h.now };
    return createDeliver({
      store: h.store,
      clock,
      random: () => 0.5,
      lock: createSendLock(h.redis, 'test-worker'),
      throttle: createDomainThrottle({ redis: h.redis, rates: DEFAULT_RATES, now: clock.now }),
      warmup: createWarmupCounter(h.redis),
      domains: repository,
      keys: createDkimKeyCache({
        source: repository,
        cipher: h.cipher,
        now: clock.now,
        ed25519Enabled: false,
      }),
      transport: createDirectTransport({
        resolveMx:
          resolveMx ??
          (() =>
            Promise.resolve({ kind: 'hosts', hosts: [{ exchange: '127.0.0.1', priority: 10 }] })),
        pool,
        heloName: 'mail.example.com',
        port: h.smtp.port,
      }),
      logger: pino({ level: 'silent' }),
      config: {
        mode: 'direct',
        defaultDomain: DOMAIN,
        defaultFromName: 'Schedulr',
        apiUrl: 'https://api.example.com',
        verpSecret: VERP_SECRET,
        warmupEnabled: false,
        ...config,
      },
    });
  };

  return h;
}
