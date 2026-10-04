import { Prisma } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling/time';

import type { DomainKeyRecord } from './dkim/key-cache';

/** A sending domain as the mailer uses it (keys still encrypted). */
export interface SendingDomain extends DomainKeyRecord {
  returnPathDomain: string;
  warmupStartedAt: number | null;
}

/** Everything `domain:*` commands read (M8). */
export interface DomainDetails extends SendingDomain {
  dkimPublicKey: string;
  isDefault: boolean;
  createdAt: number;
  checkedAt: number | null;
}

export interface NewEmailDomain {
  /** Chosen up front: the key ciphertexts are bound to it (AAD). */
  id: string;
  domain: string;
  returnPathDomain: string;
  dkimSelector: string;
  encryptedDkimKey: string;
  dkimPublicKey: string;
  ed25519Selector: string | null;
  encryptedEd25519Key: string | null;
  isDefault: boolean;
  warmupStartedAt: number;
}

/** One row of `EmailDomain.checks`, keyed by check name. */
export type StoredDomainChecks = Record<string, { status: string; detail: string }>;

const DOMAIN_DETAILS = {
  id: true,
  domain: true,
  returnPathDomain: true,
  dkimSelector: true,
  encryptedDkimKey: true,
  dkimPublicKey: true,
  ed25519Selector: true,
  encryptedEd25519Key: true,
  isDefault: true,
  warmupStartedAt: true,
  createdAt: true,
  checkedAt: true,
} as const;

type DomainDetailsRow = Prisma.EmailDomainGetPayload<{ select: typeof DOMAIN_DETAILS }>;

const toDomainDetails = (row: DomainDetailsRow): DomainDetails => ({
  ...row,
  warmupStartedAt: row.warmupStartedAt?.getTime() ?? null,
  createdAt: row.createdAt.getTime(),
  checkedAt: row.checkedAt?.getTime() ?? null,
});

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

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

    async findDomainDetails(domain: string): Promise<DomainDetails | null> {
      const row = await prisma.emailDomain.findUnique({
        where: { domain },
        select: DOMAIN_DETAILS,
      });
      return row === null ? null : toDomainDetails(row);
    },

    /** Null when the domain already exists (unique violation): callers report it, not crash. */
    async createDomain(input: NewEmailDomain): Promise<DomainDetails | null> {
      try {
        const row = await prisma.emailDomain.create({
          data: { ...input, warmupStartedAt: toDbInstant(input.warmupStartedAt) },
          select: DOMAIN_DETAILS,
        });
        return toDomainDetails(row);
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    },

    async saveDomainChecks(
      id: string,
      checks: StoredDomainChecks,
      checkedAt: number,
    ): Promise<void> {
      await prisma.emailDomain.update({
        where: { id },
        data: { checks, checkedAt: toDbInstant(checkedAt) },
      });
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
