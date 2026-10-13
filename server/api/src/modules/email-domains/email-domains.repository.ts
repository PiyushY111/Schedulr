import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { DkimKeyStatusValue, MtaStsModeValue, WarmupSchedule } from '@scheduler/shared';

import type { Database } from '../../lib/db';

export interface StoredDkimKey {
  id: string;
  selector: string;
  publicKey: string;
  status: DkimKeyStatusValue;
  activatedAt: number | null;
  retireAfter: number | null;
  retiredAt: number | null;
}

export interface StoredDomain {
  id: string;
  domain: string;
  returnPathDomain: string;
  isDefault: boolean;
  checkedAt: number | null;
  /** `EmailDomain.checks` JSON as the mailer wrote it. */
  checks: unknown;
  dkimSelector: string;
  dkimPublicKey: string;
  ed25519Selector: string | null;
  encryptedEd25519Key: string | null;
  mtaStsMode: string;
  mtaStsPolicyId: string | null;
  mtaStsMx: string[];
  /** Phase 10 M10. */
  warmupStartedAt: number | null;
  warmupSchedule: unknown;
  keys: StoredDkimKey[];
}

export interface DmarcRowRecord {
  sourceIp: string;
  count: number;
  dkimResult: string;
  spfResult: string;
}

export interface DmarcReportRecord {
  id: string;
  orgName: string;
  reportId: string;
  beginAt: number;
  endAt: number;
  messages: number;
}

export interface EmailDomainsRepository {
  listDomains: () => Promise<StoredDomain[]>;
  findDomain: (id: string) => Promise<StoredDomain | null>;
  /** Throws a unique violation when the selector is taken (a concurrent rotation). */
  insertPendingKey: (key: {
    domainId: string;
    selector: string;
    publicKey: string;
    encryptedPrivateKey: string;
  }) => Promise<void>;
  /** True when a PENDING_DNS key was removed. */
  deletePendingKey: (domainId: string) => Promise<boolean>;
  saveMtaSts: (
    id: string,
    policy: { mode: MtaStsModeValue; mx: string[]; policyId: string },
  ) => Promise<void>;
  findMtaStsPolicy: (domain: string) => Promise<{ mode: string; mx: string[] } | null>;
  /** Phase 10 M10: aggregate rows of reports that began at or after `since`. */
  findDmarcRows: (domain: string, since: number) => Promise<DmarcRowRecord[]>;
  listDmarcReports: (domain: string, since: number, limit: number) => Promise<DmarcReportRecord[]>;
  saveWarmupSchedule: (id: string, schedule: WarmupSchedule) => Promise<void>;
}

const SELECT = {
  id: true,
  domain: true,
  returnPathDomain: true,
  isDefault: true,
  checkedAt: true,
  checks: true,
  dkimSelector: true,
  dkimPublicKey: true,
  ed25519Selector: true,
  encryptedEd25519Key: true,
  mtaStsMode: true,
  mtaStsPolicyId: true,
  mtaStsMx: true,
  warmupStartedAt: true,
  warmupSchedule: true,
  dkimKeys: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      selector: true,
      publicKey: true,
      status: true,
      activatedAt: true,
      retireAfter: true,
      retiredAt: true,
    },
  },
} as const;

const instant = (value: Date | null) => (value === null ? null : fromDbInstant(value));

type Row = NonNullable<Awaited<ReturnType<Database['emailDomain']['findFirst']>>> & {
  dkimKeys: {
    id: string;
    selector: string;
    publicKey: string;
    status: DkimKeyStatusValue;
    activatedAt: Date | null;
    retireAfter: Date | null;
    retiredAt: Date | null;
  }[];
};

const toStored = ({ dkimKeys, checkedAt, warmupStartedAt, ...row }: Row): StoredDomain => ({
  id: row.id,
  domain: row.domain,
  returnPathDomain: row.returnPathDomain,
  isDefault: row.isDefault,
  checks: row.checks,
  dkimSelector: row.dkimSelector,
  dkimPublicKey: row.dkimPublicKey,
  ed25519Selector: row.ed25519Selector,
  encryptedEd25519Key: row.encryptedEd25519Key,
  mtaStsMode: row.mtaStsMode,
  mtaStsPolicyId: row.mtaStsPolicyId,
  mtaStsMx: row.mtaStsMx,
  warmupStartedAt: instant(warmupStartedAt),
  warmupSchedule: row.warmupSchedule,
  checkedAt: instant(checkedAt),
  keys: dkimKeys.map((key) => ({
    ...key,
    activatedAt: instant(key.activatedAt),
    retireAfter: instant(key.retireAfter),
    retiredAt: instant(key.retiredAt),
  })),
});

/** Phase 10 M9: sending domains, their DKIM keys and MTA-STS policy (the only Prisma caller). */
export function createEmailDomainsRepository(prisma: Database): EmailDomainsRepository {
  return {
    async listDomains() {
      const rows = await prisma.emailDomain.findMany({
        select: SELECT,
        orderBy: { domain: 'asc' },
      });
      return rows.map((row) => toStored(row as Row));
    },

    async findDomain(id) {
      const row = await prisma.emailDomain.findUnique({ where: { id }, select: SELECT });
      return row === null ? null : toStored(row as Row);
    },

    async insertPendingKey(key) {
      await prisma.dkimKey.create({ data: { ...key, status: 'PENDING_DNS' } });
    },

    async deletePendingKey(domainId) {
      const { count } = await prisma.dkimKey.deleteMany({
        where: { domainId, status: 'PENDING_DNS' },
      });
      return count > 0;
    },

    async saveMtaSts(id, { mode, mx, policyId }) {
      await prisma.emailDomain.update({
        where: { id },
        data: { mtaStsMode: mode, mtaStsMx: mx, mtaStsPolicyId: policyId },
      });
    },

    async findDmarcRows(domain, since) {
      return prisma.dmarcRecord.findMany({
        where: { report: { domain, beginAt: { gte: toDbInstant(since) } } },
        select: { sourceIp: true, count: true, dkimResult: true, spfResult: true },
      });
    },

    async listDmarcReports(domain, since, limit) {
      const rows = await prisma.dmarcReport.findMany({
        where: { domain, beginAt: { gte: toDbInstant(since) } },
        orderBy: { beginAt: 'desc' },
        take: limit,
        select: {
          id: true,
          orgName: true,
          reportId: true,
          beginAt: true,
          endAt: true,
          records: { select: { count: true } },
        },
      });
      return rows.map(({ records, beginAt, endAt, ...row }) => ({
        ...row,
        beginAt: fromDbInstant(beginAt),
        endAt: fromDbInstant(endAt),
        messages: records.reduce((sum, record) => sum + record.count, 0),
      }));
    },

    async saveWarmupSchedule(id, schedule) {
      await prisma.emailDomain.update({ where: { id }, data: { warmupSchedule: schedule } });
    },

    async findMtaStsPolicy(domain) {
      const row = await prisma.emailDomain.findUnique({
        where: { domain },
        select: { mtaStsMode: true, mtaStsMx: true },
      });
      return row === null ? null : { mode: row.mtaStsMode, mx: row.mtaStsMx };
    },
  };
}
