import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';

import type { Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import type { DnsResolve, EmailStore } from '@scheduler/email-engine';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
import {
  createQueue,
  createRedisConnection,
  enqueueInbound,
  QueueName,
  waitForRedis,
} from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { MailerEnv } from '@scheduler/shared/env';

import { createDkimKeyCache } from './dkim/key-cache';
import type { DkimKeyCache } from './dkim/key-cache';
import { generateDkimKeys } from './domain/dkim-keys';
import { createDomainJobs } from './domain/domain-jobs';
import { createDomainService } from './domain/domain-service';
import { createDomainWorker, registerDomainSchedulers } from './domain/domain-worker';
import { createMtaStsFetcher } from './domain/mta-sts-fetch';
import { createReturnPathDomains } from './inbound/addresses';
import { createDmarcIngest } from './inbound/dmarc';
import { createInboundHandler, createInboundRateLimit } from './inbound/inbound-processor';
import { createBounceListener } from './inbound/smtp-listener';
import { systemClock } from './lib/clock';
import { createDatabase } from './lib/db';
import type { Database } from './lib/db';
import { createLogger } from './logger';
import type { Logger } from './logger';
import { createBrevoTransport } from './outbound/brevo-transport';
import { createDeliver } from './outbound/deliver';
import type { Deliver } from './outbound/deliver';
import { createMxResolver, createRedisMxCache } from './outbound/mx-resolver';
import { createResendTransport } from './outbound/resend-transport';
import { createSendLock } from './outbound/send-lock';
import { createSmtpPool } from './outbound/smtp-pool';
import type { SmtpPool } from './outbound/smtp-pool';
import { createDirectTransport, createRelayTransport } from './outbound/transport';
import type { Transport } from './outbound/transport';
import { createMailerWorker } from './processor';
import { createMailerRepository } from './repository';
import type { MailerRepository } from './repository';
import { createDomainThrottle } from './throttle/domain-throttle';
import { parseRates } from './throttle/groups';
import { createWarmupCounter } from './throttle/warmup-counter';

export interface Closer {
  name: string;
  close(): Promise<unknown>;
}

export interface MailerDeps {
  env: MailerEnv;
  logger: Logger;
  prisma: Database;
  redisWorker: Redis;
  redisProducer: Redis;
  store: EmailStore;
  repository: MailerRepository;
  keys: DkimKeyCache;
  pool: SmtpPool;
  transport: Transport;
  deliver: Deliver;
  clock: { now: () => number };
  connect(timeoutMs: number): Promise<void>;
  /** Starts consuming delivery and inbound-report jobs. */
  startWorker(): Worker;
  /** Starts the bounce listener (M5); resolves with the bound port. */
  startListener(): Promise<number>;
  /** Phase 10 M9: registers the daily domain schedulers and consumes `email-domain` jobs. */
  startDomainJobs(): Promise<Worker>;
  /** In shutdown order. */
  closers(): Closer[];
}

const DNS_CHECK_TIMEOUT_MS = 3_000;

/** The mailer's composition root (the only place the Prisma EmailStore is wired: Phase 7 D2). */
export function buildMailerDeps(env: MailerEnv): MailerDeps {
  const logger = createLogger(env);
  const prisma = createDatabase(env);
  const redisWorker = createRedisConnection(env.REDIS_URL, 'worker', 'mailer');
  const redisProducer = createRedisConnection(env.REDIS_URL, 'producer', 'mailer-producer');
  for (const client of [redisWorker, redisProducer]) {
    client.on('error', (err: Error) => {
      logger.warn({ err }, 'Mailer Redis connection error');
    });
  }

  const clock = systemClock;
  const store = createPrismaEmailStore(prisma);
  const repository = createMailerRepository(prisma);
  const cipher = createTokenCipher(
    parseKeyring(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID),
  );
  const keys = createDkimKeyCache({
    source: repository,
    cipher,
    now: clock.now,
    ed25519Enabled: env.DKIM_ED25519_ENABLED,
  });
  const pool = createSmtpPool({ maxPerHost: env.MAILER_MAX_CONN_PER_HOST });
  const dns = new Resolver({ timeout: 5_000, tries: 2 });
  const transportFor = (mode: MailerEnv['MAIL_DELIVERY_MODE']): Transport => {
    switch (mode) {
      case 'relay':
        return createRelayTransport({
          pool,
          host: env.SMTP_RELAY_HOST,
          port: env.SMTP_RELAY_PORT,
          secure: env.SMTP_RELAY_SECURE,
          heloName: env.MAILER_HELO_HOSTNAME,
          // The env schema requires both or neither.
          auth:
            env.SMTP_RELAY_USER === undefined || env.SMTP_RELAY_PASS === undefined
              ? undefined
              : { user: env.SMTP_RELAY_USER, pass: env.SMTP_RELAY_PASS },
        });
      case 'brevo':
        // The env schema requires the key in this mode.
        return createBrevoTransport({ apiKey: env.BREVO_API_KEY ?? '' });
      case 'resend':
        // The env schema requires the key in this mode.
        return createResendTransport({ apiKey: env.RESEND_API_KEY ?? '' });
      case 'direct':
        return createDirectTransport({
          resolveMx: createMxResolver({
            dns: { resolveMx: (domain) => dns.resolveMx(domain) },
            cache: createRedisMxCache(redisProducer),
          }),
          pool,
          heloName: env.MAILER_HELO_HOSTNAME,
          localAddress: env.MAILER_BIND_ADDRESS,
        });
    }
  };
  const transport = transportFor(env.MAIL_DELIVERY_MODE);
  const deliver = createDeliver({
    store,
    clock,
    lock: createSendLock(redisProducer, `${hostname()}:${String(process.pid)}`),
    throttle: createDomainThrottle({
      redis: redisProducer,
      rates: parseRates(env.MAILER_THROTTLE_JSON),
      now: clock.now,
    }),
    warmup: createWarmupCounter(redisProducer),
    domains: repository,
    keys,
    transport,
    logger,
    config: {
      mode: env.MAIL_DELIVERY_MODE,
      defaultDomain: env.EMAIL_DEFAULT_DOMAIN,
      defaultFromName: env.EMAIL_FROM_NAME,
      apiUrl: env.API_PUBLIC_URL,
      verpSecret: env.EMAIL_VERP_SECRET,
      warmupEnabled: env.MAILER_WARMUP_ENABLED,
    },
  });

  const returnPathDomains = createReturnPathDomains({
    list: () => repository.listReturnPathDomains(),
    defaultDomain: env.EMAIL_DEFAULT_DOMAIN,
    now: clock.now,
  });
  const inbound = createInboundHandler({
    store,
    clock,
    verpSecret: env.EMAIL_VERP_SECRET,
    returnPathDomains,
    logger,
    // Phase 10 M10: aggregate reports sent to dmarc@<bounce domain>.
    ingestDmarc: createDmarcIngest({ repository, logger }),
  });
  // Phase 10 M9: DNS checks through each DNS_CHECK_SERVERS resolver (a rotated key activates once
  // all of them serve it), blocklists through DNSBL_RESOLVER when set.
  const checkResolvers: DnsResolve[] = env.DNS_CHECK_SERVERS.map((server) => {
    const resolver = new Resolver({ timeout: DNS_CHECK_TIMEOUT_MS, tries: 2 });
    resolver.setServers([server]);
    return (name, rrtype) => resolver.resolve(name, rrtype);
  });
  const blocklistDns = new Resolver({ timeout: DNS_CHECK_TIMEOUT_MS, tries: 1 });
  if (env.DNSBL_RESOLVER !== undefined) blocklistDns.setServers([env.DNSBL_RESOLVER]);
  const domainJobs = createDomainJobs({
    repository,
    domains: createDomainService({
      repository,
      cipher,
      now: clock.now,
      generateKeys: generateDkimKeys,
      resolve: checkResolvers[0] ?? ((name, rrtype) => dns.resolve(name, rrtype)),
      fetchPolicy: createMtaStsFetcher(),
    }),
    keyCache: keys,
    resolvers: checkResolvers,
    resolveA: (name) => blocklistDns.resolve4(name),
    identity: { mailerIp: env.MAILER_PUBLIC_IP, heloHostname: env.MAILER_HELO_HOSTNAME },
    dqsKey: env.SPAMHAUS_DQS_KEY,
    now: clock.now,
    logger,
  });
  const domainQueue = createQueue(QueueName.EMAIL_DOMAIN, redisProducer);
  let domainWorker: Worker | undefined;

  const producerQueue = createQueue(QueueName.EMAIL_DELIVERY, redisProducer);
  const tls =
    env.MAILER_TLS_CERT === undefined || env.MAILER_TLS_KEY === undefined
      ? undefined
      : {
          cert: readFileSync(env.MAILER_TLS_CERT, 'utf8'),
          key: readFileSync(env.MAILER_TLS_KEY, 'utf8'),
        };
  const listener = createBounceListener({
    port: env.MAILER_INBOUND_PORT,
    // Dev: 127.0.0.1:2525 only. Production: bounce.<domain> MX points here on port 25.
    host: env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1',
    name: env.MAILER_HELO_HOSTNAME,
    tls,
    verpSecret: env.EMAIL_VERP_SECRET,
    returnPathDomains,
    allowMessage: createInboundRateLimit({ redis: redisProducer, now: clock.now }),
    enqueue: (payload) => enqueueInbound(producerQueue as unknown as EmailQueueLike, payload),
    now: clock.now,
    logger,
  });

  let worker: Worker | undefined;
  let listening = false;

  return {
    env,
    logger,
    prisma,
    redisWorker,
    redisProducer,
    store,
    repository,
    keys,
    pool,
    transport,
    deliver,
    clock,
    async connect(timeoutMs) {
      await Promise.all([
        waitForRedis(redisWorker, timeoutMs),
        waitForRedis(redisProducer, timeoutMs),
        prisma.$connect(),
      ]);
    },
    startWorker() {
      worker = createMailerWorker({
        connection: redisWorker,
        concurrency: env.MAILER_CONCURRENCY,
        deliver,
        inbound,
        store,
        clock,
        repository,
        logger,
      });
      return worker;
    },
    async startDomainJobs() {
      await registerDomainSchedulers(domainQueue, logger);
      domainWorker = createDomainWorker({ connection: redisWorker, jobs: domainJobs, logger });
      return domainWorker;
    },
    async startListener() {
      const port = await listener.listen();
      listening = true;
      return port;
    },
    closers() {
      return [
        // Stop accepting reports first, then stop taking jobs; in-flight SMTP sessions finish
        // (worker.close waits for the active jobs).
        {
          name: 'bounce-listener',
          close: () => (listening ? listener.close() : Promise.resolve()),
        },
        { name: 'worker', close: () => worker?.close() ?? Promise.resolve() },
        { name: 'domain-worker', close: () => domainWorker?.close() ?? Promise.resolve() },
        { name: 'queue', close: () => producerQueue.close() },
        { name: 'domain-queue', close: () => domainQueue.close() },
        {
          name: 'smtp-pool',
          close: () => {
            pool.close();
            return Promise.resolve();
          },
        },
        {
          name: 'dkim-keys',
          close: () => {
            keys.clear();
            return Promise.resolve();
          },
        },
        { name: 'redis', close: () => Promise.all([redisWorker.quit(), redisProducer.quit()]) },
        { name: 'prisma', close: () => prisma.$disconnect() },
      ];
    },
  };
}
