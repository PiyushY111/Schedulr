import { fromDbInstant } from '@scheduler/scheduling';
import type { DkimKeyStatusValue, MtaStsModeValue } from '@scheduler/shared';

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
  keys: StoredDkimKey[];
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

const toStored = ({ dkimKeys, checkedAt, ...row }: Row): StoredDomain => ({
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

    async findMtaStsPolicy(domain) {
      const row = await prisma.emailDomain.findUnique({
        where: { domain },
        select: { mtaStsMode: true, mtaStsMx: true },
      });
      return row === null ? null : { mode: row.mtaStsMode, mx: row.mtaStsMx };
    },
  };
}
