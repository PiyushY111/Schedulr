import {
  capForDay,
  NON_TRANSACTIONAL_SHARE,
  PROVIDER_GROUPS,
  warmupCounterKey,
  warmupDay,
  buildDnsRecords,
  dkimKeyAad,
  dkimRecordName,
  dkimTxtValue,
  ed25519PublicKey,
  MTA_STS_DEFAULT_MAX_AGE,
  mtaStsPolicyUrl,
  nextSelector,
  renderMtaStsPolicy,
  reportAddresses,
  splitTxt,
  startRotationCheck,
} from '@scheduler/email-engine';
import type { DkimKeyPair, DnsRecord } from '@scheduler/email-engine';
import { toIsoUtc } from '@scheduler/scheduling';
import { parseStoredWarmupSchedule, warmupScheduleSchema } from '@scheduler/shared';
import type {
  DmarcSummaryView,
  WarmupUpdate,
  WarmupView,
  DkimRotationView,
  DomainChecksView,
  DomainCheckView,
  DomainRecordView,
  EmailDomainView,
  MtaStsModeValue,
  MtaStsUpdate,
  MtaStsView,
} from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import { ConflictError, NotFoundError } from '../../lib/errors';

import { summarizeDmarc } from './dmarc-summary';
import type { EmailDomainsRepository, StoredDomain } from './email-domains.repository';

export interface EmailDomainsServiceDeps {
  repository: EmailDomainsRepository;
  cipher: Pick<TokenCipher, 'encrypt' | 'decrypt'>;
  /** `domain-check` on the mailer's `email-domain` queue. */
  enqueueCheck: (domainId: string) => Promise<unknown>;
  /** MAILER_PUBLIC_IP / MAILER_HELO_HOSTNAME: what the records point at. */
  identity: { mailerIp: string | undefined; heloHostname: string };
  generateKeyPair: () => DkimKeyPair;
  /** Phase 10 M10: today's warm-up counters (Redis MGET of the mailer's keys); missing = 0. */
  warmupCounts: (keys: readonly string[]) => Promise<number[]>;
  clock: Clock;
}

const DAY_MS = 86_400_000;
const DMARC_REPORT_LIST_LIMIT = 50;

const MTA_STS_HOST_PREFIX = 'mta-sts.';
const BLOCKLIST_PREFIX = 'blocklist:';
const STATUSES = new Set(['pass', 'warn', 'fail']);

const isoOrNull = (ms: number | null) => (ms === null ? null : toIsoUtc(ms));

const isMode = (value: string): value is MtaStsModeValue =>
  value === 'testing' || value === 'enforce' || value === 'none';

/** RFC 8461 `id=`: 1–32 alphanumerics; a UTC timestamp changes with every policy. */
const policyIdAt = (ms: number) => toIsoUtc(ms).replace(/[^0-9T]/g, '');

const recordView = ({
  purpose,
  name,
  type,
  value,
  strings,
  note,
}: DnsRecord): DomainRecordView => ({
  purpose,
  name,
  type,
  value,
  ...(strings === undefined ? {} : { strings }),
  ...(note === undefined ? {} : { note }),
});

function checksOf(stored: unknown): DomainCheckView[] {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return [];
  const rows = Object.entries(stored as Record<string, unknown>).flatMap(([name, value]) => {
    const { status, detail } = (value ?? {}) as { status?: unknown; detail?: unknown };
    if (typeof status !== 'string' || !STATUSES.has(status)) return [];
    return [
      {
        name,
        status: status as DomainCheckView['status'],
        detail: typeof detail === 'string' ? detail : '',
      },
    ];
  });
  return [
    ...rows.filter((row) => !row.name.startsWith(BLOCKLIST_PREFIX)),
    ...rows.filter((row) => row.name.startsWith(BLOCKLIST_PREFIX)),
  ];
}

/**
 * Phase 10 M9: Email → Domain. Records the owner must publish, the mailer's latest check results,
 * DKIM rotation (the mailer activates and retires keys) and the hosted MTA-STS policy.
 */
export function createEmailDomainsService(deps: EmailDomainsServiceDeps) {
  const { repository, cipher, clock } = deps;

  async function load(id: string): Promise<StoredDomain> {
    const domain = await repository.findDomain(id);
    if (domain === null) throw new NotFoundError('Email domain not found');
    return domain;
  }

  function ed25519Of(domain: StoredDomain) {
    const { ed25519Selector, encryptedEd25519Key } = domain;
    if (ed25519Selector === null || encryptedEd25519Key === null) return undefined;
    const pem = cipher.decrypt(encryptedEd25519Key, dkimKeyAad(domain.id, ed25519Selector));
    return { selector: ed25519Selector, publicKey: ed25519PublicKey(pem) };
  }

  const viewOf = (domain: StoredDomain): EmailDomainView => ({
    id: domain.id,
    domain: domain.domain,
    returnPathDomain: domain.returnPathDomain,
    isDefault: domain.isDefault,
    checkedAt: isoOrNull(domain.checkedAt),
    mtaSts: {
      mode: isMode(domain.mtaStsMode) ? domain.mtaStsMode : 'testing',
      policyId: domain.mtaStsPolicyId,
      mx: domain.mtaStsMx,
    },
    dkimKeys: domain.keys.map((key) => ({
      id: key.id,
      selector: key.selector,
      status: key.status,
      activatedAt: isoOrNull(key.activatedAt),
      retireAfter: isoOrNull(key.retireAfter),
      retiredAt: isoOrNull(key.retiredAt),
    })),
  });

  async function warmupViewOf(domain: StoredDomain): Promise<WarmupView> {
    const now = clock.now();
    const schedule = parseStoredWarmupSchedule(domain.warmupSchedule);
    const day = warmupDay(domain.warmupStartedAt, now);
    const cap = day === null ? null : capForDay(schedule, day);
    const counts = await deps.warmupCounts(
      PROVIDER_GROUPS.map((group) => warmupCounterKey(domain.domain, group, now)),
    );
    return {
      startedAt: isoOrNull(domain.warmupStartedAt),
      day,
      unlimitedFromDay: schedule.unlimitedFromDay,
      cap,
      nonTransactionalCap: cap === null ? null : Math.floor(cap * NON_TRANSACTIONAL_SHARE),
      usage: PROVIDER_GROUPS.map((group, i) => ({ group, sent: counts[i] ?? 0 })),
      schedule,
      // Nothing (valid) stored: the default ramp applies.
      isDefaultSchedule: !warmupScheduleSchema.safeParse(domain.warmupSchedule).success,
    };
  }

  return {
    async list(): Promise<EmailDomainView[]> {
      return (await repository.listDomains()).map(viewOf);
    },

    async records(id: string): Promise<DomainRecordView[]> {
      const domain = await load(id);
      const { mailerIp, heloHostname } = deps.identity;
      if (mailerIp === undefined) {
        throw new ConflictError(
          'MAILER_PUBLIC_IP is not set on the API: the records need the mailer’s public address',
        );
      }
      const pending = domain.keys.find((key) => key.status === 'PENDING_DNS');
      const reports = reportAddresses(domain.returnPathDomain);
      return buildDnsRecords({
        domain: domain.domain,
        returnPathDomain: domain.returnPathDomain,
        mailerIp,
        mailerHost: heloHostname,
        dkim: { selector: domain.dkimSelector, publicKey: domain.dkimPublicKey },
        ed25519: ed25519Of(domain),
        dmarcRua: reports.dmarcRua,
        tlsRptRua: reports.tlsRptRua,
        pendingDkim:
          pending === undefined
            ? undefined
            : { selector: pending.selector, publicKey: pending.publicKey },
        mtaSts:
          domain.mtaStsPolicyId === null || domain.mtaStsMx.length === 0
            ? undefined
            : { policyId: domain.mtaStsPolicyId },
      }).map(recordView);
    },

    async checks(id: string): Promise<DomainChecksView> {
      const domain = await load(id);
      return { checkedAt: isoOrNull(domain.checkedAt), checks: checksOf(domain.checks) };
    },

    /** "Re-check": the mailer runs the checks (and moves a rotation on) within moments. */
    async recheck(id: string): Promise<void> {
      await load(id);
      await deps.enqueueCheck(id);
    },

    async rotate(id: string): Promise<DkimRotationView> {
      const domain = await load(id);
      const allowed = startRotationCheck(domain.keys);
      if (!allowed.ok) {
        throw new ConflictError(
          allowed.reason === 'rotation_in_progress'
            ? 'A new key is already waiting for DNS: publish it, or cancel the rotation'
            : 'This domain has no active key to rotate from',
          { details: { reason: allowed.reason } },
        );
      }
      const taken = [
        ...domain.keys.map((key) => key.selector),
        ...(domain.ed25519Selector === null ? [] : [domain.ed25519Selector]),
      ];
      const selector = nextSelector(taken, clock.now());
      const pair = deps.generateKeyPair();
      await repository.insertPendingKey({
        domainId: id,
        selector,
        publicKey: pair.publicKey,
        encryptedPrivateKey: cipher.encrypt(pair.privateKey, dkimKeyAad(id, selector)),
      });
      const value = dkimTxtValue({ type: 'rsa', publicKey: pair.publicKey });
      return {
        selector,
        record: {
          purpose: 'DKIM (new key, rotation in progress)',
          name: dkimRecordName(selector, domain.domain),
          type: 'TXT',
          value,
          strings: splitTxt(value),
          note: 'Publish next to the current key; it becomes active once DNS serves it.',
        },
      };
    },

    async cancelRotation(id: string): Promise<void> {
      await load(id);
      if (!(await repository.deletePendingKey(id))) {
        throw new NotFoundError('No rotation is waiting for DNS');
      }
    },

    async setMtaSts(id: string, { mode, mx }: MtaStsUpdate): Promise<MtaStsView> {
      const domain = await load(id);
      const policyId = policyIdAt(clock.now());
      await repository.saveMtaSts(id, { mode, mx, policyId });
      const value = `v=STSv1; id=${policyId}`;
      return {
        mode,
        mx,
        policyId,
        policyUrl: mtaStsPolicyUrl(domain.domain),
        record: {
          purpose: 'MTA-STS (TLS for mail to this domain)',
          name: `_mta-sts.${domain.domain}`,
          type: 'TXT',
          value,
          strings: splitTxt(value),
          note: 'Publish this new id=: senders only fetch the policy again when it changes.',
        },
      };
    },

    /** Phase 10 M10: the DMARC page section for the last `days`. */
    async dmarc(id: string, days: number): Promise<DmarcSummaryView> {
      const domain = await load(id);
      const since = clock.now() - days * DAY_MS;
      const ourIps = deps.identity.mailerIp === undefined ? [] : [deps.identity.mailerIp];
      const [rows, reports] = await Promise.all([
        repository.findDmarcRows(domain.domain, since),
        repository.listDmarcReports(domain.domain, since, DMARC_REPORT_LIST_LIMIT),
      ]);
      return {
        days,
        ...summarizeDmarc(rows, ourIps),
        reports: reports.map((report) => ({
          ...report,
          beginAt: toIsoUtc(report.beginAt),
          endAt: toIsoUtc(report.endAt),
        })),
      };
    },

    async warmup(id: string): Promise<WarmupView> {
      return warmupViewOf(await load(id));
    },

    /** Phase 10 M10: an edited schedule (validated monotonic by the route schema). */
    async setWarmup(id: string, { schedule }: WarmupUpdate): Promise<WarmupView> {
      const domain = await load(id);
      await repository.saveWarmupSchedule(id, schedule);
      return warmupViewOf({ ...domain, warmupSchedule: schedule });
    },

    /** The text for `GET /.well-known/mta-sts.txt` on `mta-sts.<domain>`; null → 404. */
    async policyFor(host: string): Promise<string | null> {
      const name = host.toLowerCase().replace(/\.$/, '');
      if (!name.startsWith(MTA_STS_HOST_PREFIX)) return null;
      const policy = await repository.findMtaStsPolicy(name.slice(MTA_STS_HOST_PREFIX.length));
      if (policy === null || policy.mx.length === 0 || !isMode(policy.mode)) return null;
      return renderMtaStsPolicy({
        mode: policy.mode,
        mx: policy.mx,
        maxAge: MTA_STS_DEFAULT_MAX_AGE,
      });
    },
  };
}

export type EmailDomainsService = ReturnType<typeof createEmailDomainsService>;
