import type { PrismaClient } from '@scheduler/db';

import type { DomainKeyRecord } from './dkim/key-cache';

/** A sending domain as the mailer uses it (keys still encrypted). */
export interface SendingDomain extends DomainKeyRecord {
  returnPathDomain: string;
  warmupStartedAt: number | null;
}

export interface DeadLetterInput {
  queue: string;
  jobId: string;
  name: string;
  data: unknown;
  failedReason: string;
  stacktrace: string[];
  attemptsMade: number;
}

/** The mailer's own reads and writes; message state goes through the engine's EmailStore. */
export function createMailerRepository(prisma: PrismaClient) {
  return {
    async findDomain(domain: string): Promise<SendingDomain | null> {
      const row = await prisma.emailDomain.findUnique({
        where: { domain },
        select: {
          id: true,
          domain: true,
          returnPathDomain: true,
          dkimSelector: true,
          encryptedDkimKey: true,
          ed25519Selector: true,
          encryptedEd25519Key: true,
          warmupStartedAt: true,
        },
      });
      return row === null
        ? null
        : { ...row, warmupStartedAt: row.warmupStartedAt?.getTime() ?? null };
    },

    async listReturnPathDomains(): Promise<string[]> {
      const rows = await prisma.emailDomain.findMany({ select: { returnPathDomain: true } });
      return rows.map((row) => row.returnPathDomain);
    },

    async recordDeadLetter({ queue, jobId, data, ...rest }: DeadLetterInput): Promise<void> {
      const values = { ...rest, data: data ?? {} };
      await prisma.deadLetterJob.upsert({
        where: { queue_jobId: { queue, jobId } },
        create: { queue, jobId, ...values },
        update: values,
      });
    },
  };
}

export type MailerRepository = ReturnType<typeof createMailerRepository>;
