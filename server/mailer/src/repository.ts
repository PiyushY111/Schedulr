import { Prisma } from '@scheduler/db';
import type { DkimKeyStatus, PrismaClient } from '@scheduler/db';
import type { DmarcAggregateReport } from '@scheduler/email-engine';
import { toDbInstant } from '@scheduler/scheduling/time';

import type { DomainKeyRecord } from './dkim/key-cache';

/** A sending domain as the mailer uses it (keys still encrypted). */
export interface SendingDomain extends DomainKeyRecord {
  returnPathDomain: string;
  warmupStartedAt: number | null;
  /** Phase 10 M10: the stored schedule JSON (null = the default ramp). */
  warmupSchedule: unknown;
}

/** Everything `domain:*` commands read (M8). */
export interface DomainDetails extends SendingDomain {
  dkimPublicKey: string;
  isDefault: boolean;
  createdAt: number;
  checkedAt: number | null;
  /** Phase 10 M9: the hosted MTA-STS policy (null id / empty mx = not set up). */
  mtaStsPolicyId: string | null;
  mtaStsMx: string[];
}

/** Phase 10 M9: a row of `dkim_keys` as rotation sees it (private key still encrypted). */
export interface StoredDkimKey {
  id: string;
  selector: string;
  publicKey: string;
  encryptedPrivateKey: string;
  status: DkimKeyStatus;
  retireAfter: number | null;
}

/** `dns`: everything but `blocklist:*` (the DNS run); `blocklist`: only `blocklist:*`. */
export type ChecksScope = 'dns' | 'blocklist';

const BLOCKLIST_PREFIX = 'blocklist:';

/** Replaces the entries of one scope, keeping the other run's entries. */
export function mergeChecks(
  existing: unknown,
  incoming: StoredDomainChecks,
  scope: ChecksScope,
): StoredDomainChecks {
  const current =
    typeof existing === 'object' && existing !== null && !Array.isArray(existing)
      ? (existing as StoredDomainChecks)
      : {};
  const kept = Object.entries(current).filter(([key]) =>
    scope === 'dns' ? key.startsWith(BLOCKLIST_PREFIX) : !key.startsWith(BLOCKLIST_PREFIX),
  );
  return { ...Object.fromEntries(kept), ...incoming };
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
  warmupSchedule: true,
  createdAt: true,
  checkedAt: true,
  mtaStsPolicyId: true,
  mtaStsMx: true,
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
          warmupSchedule: true,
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
          data: {
            ...input,
            warmupStartedAt: toDbInstant(input.warmupStartedAt),
            // Phase 10 M9: the signing key is also the domain's first ACTIVE rotation key.
            dkimKeys: {
              create: {
                selector: input.dkimSelector,
                publicKey: input.dkimPublicKey,
                encryptedPrivateKey: input.encryptedDkimKey,
                status: 'ACTIVE',
                activatedAt: toDbInstant(input.warmupStartedAt),
              },
            },
          },
          select: DOMAIN_DETAILS,
        });
        return toDomainDetails(row);
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    },

    /** Replaces one scope of `checks` (M9: DNS and blocklist runs keep each other's entries). */
    async saveDomainChecks(
      id: string,
      checks: StoredDomainChecks,
      checkedAt: number,
      scope: ChecksScope = 'dns',
    ): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const row = await tx.emailDomain.findUnique({ where: { id }, select: { checks: true } });
        if (row === null) return;
        await tx.emailDomain.update({
          where: { id },
          data: {
            checks: mergeChecks(row.checks, checks, scope),
            ...(scope === 'dns' ? { checkedAt: toDbInstant(checkedAt) } : {}),
          },
        });
      });
    },

    /** Phase 10 M9: every sending domain (daily checks). */
    async listDomains(): Promise<{ id: string; domain: string }[]> {
      return prisma.emailDomain.findMany({
        select: { id: true, domain: true },
        orderBy: { domain: 'asc' },
      });
    },

    async findDomainName(id: string): Promise<string | null> {
      const row = await prisma.emailDomain.findUnique({ where: { id }, select: { domain: true } });
      return row?.domain ?? null;
    },

    async listDkimKeys(domainId: string): Promise<StoredDkimKey[]> {
      const rows = await prisma.dkimKey.findMany({
        where: { domainId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          selector: true,
          publicKey: true,
          encryptedPrivateKey: true,
          status: true,
          retireAfter: true,
        },
      });
      return rows.map((row) => ({ ...row, retireAfter: row.retireAfter?.getTime() ?? null }));
    },

    /**
     * Phase 10 M9 activation, atomically: the old keys go RETIRING first (the partial unique index
     * allows one ACTIVE per domain), then the new key goes ACTIVE and becomes the signing key the
     * mailer reads from `email_domains`. False when the key is no longer PENDING_DNS (cancelled).
     */
    async activateDkimKey(input: {
      domainId: string;
      keyId: string;
      retiring: readonly string[];
      retireAfter: number;
      now: number;
    }): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const key = await tx.dkimKey.findFirst({
          where: { id: input.keyId, domainId: input.domainId, status: 'PENDING_DNS' },
        });
        if (key === null) return false;
        await tx.dkimKey.updateMany({
          where: { id: { in: [...input.retiring] }, domainId: input.domainId, status: 'ACTIVE' },
          data: { status: 'RETIRING', retireAfter: toDbInstant(input.retireAfter) },
        });
        await tx.dkimKey.update({
          where: { id: key.id },
          data: { status: 'ACTIVE', activatedAt: toDbInstant(input.now) },
        });
        await tx.emailDomain.update({
          where: { id: input.domainId },
          data: {
            dkimSelector: key.selector,
            dkimPublicKey: key.publicKey,
            encryptedDkimKey: key.encryptedPrivateKey,
          },
        });
        return true;
      });
    },

    /** Phase 10 M9: RETIRING → RETIRED; the private key material is wiped. */
    async retireDkimKey(id: string, now: number): Promise<void> {
      await prisma.dkimKey.updateMany({
        where: { id, status: 'RETIRING' },
        data: { status: 'RETIRED', retiredAt: toDbInstant(now), encryptedPrivateKey: '' },
      });
    },

    /** Phase 10 M10: DMARC reports are kept only for domains we send for. */
    async isSendingDomain(domain: string): Promise<boolean> {
      return (await prisma.emailDomain.count({ where: { domain } })) > 0;
    },

    /** Phase 10 M10: one report and its rows, once; false when (org, report id) exists. */
    async saveDmarcReport(report: DmarcAggregateReport): Promise<boolean> {
      try {
        await prisma.dmarcReport.create({
          data: {
            orgName: report.orgName,
            reportId: report.reportId,
            domain: report.domain,
            beginAt: toDbInstant(report.begin),
            endAt: toDbInstant(report.end),
            policy: { ...report.policy },
            records: {
              create: report.records.map((row) => ({
                sourceIp: row.sourceIp,
                count: row.count,
                disposition: row.disposition,
                dkimResult: row.dkim,
                spfResult: row.spf,
                headerFrom: row.headerFrom,
              })),
            },
          },
        });
        return true;
      } catch (error) {
        if (isUniqueViolation(error)) return false;
        throw error;
      }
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
