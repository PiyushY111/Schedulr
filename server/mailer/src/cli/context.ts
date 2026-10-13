import { Resolver } from 'node:dns/promises';

import { z } from 'zod';

import type { DnsResolve } from '@scheduler/email-engine';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { MailerEnv } from '@scheduler/shared/env';

import { generateDkimKeys } from '../domain/dkim-keys';
import { createDomainService } from '../domain/domain-service';
import type { DomainService, MailerIdentity } from '../domain/domain-service';
import { createMtaStsFetcher } from '../domain/mta-sts-fetch';
import { systemClock } from '../lib/clock';
import { createDatabase } from '../lib/db';
import { createMailerRepository } from '../repository';

const DNS_TIMEOUT_MS = 5_000;

/** Wrong flags or missing configuration: printed with the usage, exit code 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

export interface DomainCliContext {
  env: MailerEnv;
  domains: DomainService;
  close(): Promise<void>;
}

/** The domain:* commands need the database and the key cipher only (no Redis). */
export function createDomainCliContext(env: MailerEnv): DomainCliContext {
  const prisma = createDatabase(env);
  const dns = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 2 });
  const resolve: DnsResolve = (name, rrtype) => dns.resolve(name, rrtype);
  return {
    env,
    domains: createDomainService({
      repository: createMailerRepository(prisma),
      cipher: createTokenCipher(
        parseKeyring(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID),
      ),
      now: systemClock.now,
      generateKeys: generateDkimKeys,
      resolve,
      // Phase 10 M9: domain:check also reports MTA-STS and TLS-RPT.
      fetchPolicy: createMtaStsFetcher(),
    }),
    close: () => prisma.$disconnect(),
  };
}

/** --ip / --host flags, else MAILER_PUBLIC_IP / MAILER_HELO_HOSTNAME. */
export function mailerIdentity(
  env: MailerEnv,
  flags: { ip?: string | undefined; host?: string | undefined },
): MailerIdentity {
  const mailerIp = flags.ip ?? env.MAILER_PUBLIC_IP;
  const heloHostname = flags.host ?? env.MAILER_HELO_HOSTNAME;
  if (mailerIp === undefined) {
    throw new UsageError('The mailer IP is unknown: set MAILER_PUBLIC_IP or pass --ip <ipv4>.');
  }
  if (!z.ipv4().safeParse(mailerIp).success) {
    throw new UsageError(`--ip must be an IPv4 address (got ${mailerIp}).`);
  }
  if (heloHostname === 'localhost') {
    throw new UsageError(
      'MAILER_HELO_HOSTNAME is localhost: set it (e.g. mail.example.com) or pass --host.',
    );
  }
  return { mailerIp, heloHostname };
}
