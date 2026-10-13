import { z } from 'zod';

/** Phase 10 M9: Email → Domain (records, checks, DKIM rotation, MTA-STS). */
export const MTA_STS_MODE_VALUES = ['testing', 'enforce', 'none'] as const;
export type MtaStsModeValue = (typeof MTA_STS_MODE_VALUES)[number];

const MAX_MX_PATTERNS = 10;
/** An MX host, or `*.` plus a host (RFC 8461 §4.1: the wildcard covers one label). */
const mxPattern = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    'Use an MX host name, or *. followed by one',
  );

/** `PUT /email/domains/:id/mta-sts`: a new policy (and so a new `id=`). */
export const mtaStsUpdateSchema = z.strictObject({
  mode: z.enum(MTA_STS_MODE_VALUES),
  mx: z.array(mxPattern).min(1).max(MAX_MX_PATTERNS),
});
export type MtaStsUpdate = z.infer<typeof mtaStsUpdateSchema>;

export type DkimKeyStatusValue = 'PENDING_DNS' | 'ACTIVE' | 'RETIRING' | 'RETIRED';

export interface DkimKeyView {
  id: string;
  selector: string;
  status: DkimKeyStatusValue;
  activatedAt: string | null;
  retireAfter: string | null;
  retiredAt: string | null;
}

export interface EmailDomainView {
  id: string;
  domain: string;
  returnPathDomain: string;
  isDefault: boolean;
  checkedAt: string | null;
  mtaSts: { mode: MtaStsModeValue; policyId: string | null; mx: string[] };
  dkimKeys: DkimKeyView[];
}

export interface DomainRecordView {
  purpose: string;
  name: string;
  type: 'A' | 'PTR' | 'TXT' | 'MX';
  value: string;
  /** TXT: the value in ≤ 255-character strings. */
  strings?: string[];
  note?: string;
}

export interface DomainCheckView {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface DomainChecksView {
  checkedAt: string | null;
  checks: DomainCheckView[];
}

/** `POST /email/domains/:id/dkim/rotate`: the record the owner must publish. */
export interface DkimRotationView {
  selector: string;
  record: DomainRecordView;
}

export interface MtaStsView {
  mode: MtaStsModeValue;
  mx: string[];
  policyId: string;
  /** The TXT record to (re)publish: its `id=` changed. */
  record: DomainRecordView;
  policyUrl: string;
}

/** `GET /email/domains/:id/dmarc` (Phase 10 M10): the last `days` of aggregate reports. */
export interface DmarcSourceView {
  ip: string;
  messages: number;
  dkimPass: number;
  spfPass: number;
  /** Our sending IP (MAILER_PUBLIC_IP). */
  ours: boolean;
  /** Not ours and failing both DKIM and SPF: someone sending as this domain. */
  spoofing: boolean;
}

export interface DmarcReportListItem {
  id: string;
  orgName: string;
  reportId: string;
  beginAt: string;
  endAt: string;
  messages: number;
}

export interface DmarcSummaryView {
  days: number;
  messages: number;
  /** 0–1, null without messages. DKIM- / SPF-aligned pass rate as receivers evaluated it. */
  dkimPassRate: number | null;
  spfPassRate: number | null;
  /** Of our own IP's messages: how many passed DMARC (DKIM or SPF aligned). */
  oursPassRate: number | null;
  sources: DmarcSourceView[];
  reports: DmarcReportListItem[];
}

export interface WarmupUsageView {
  group: string;
  sent: number;
}

/** `GET /email/domains/:id/warmup`. */
export interface WarmupView {
  startedAt: string | null;
  /** Day N of warm-up (1-based), null when not started. */
  day: number | null;
  /** First day without a cap. */
  unlimitedFromDay: number;
  /** Today's cap per provider group; null = no cap. */
  cap: number | null;
  /** The part of the cap reminders, follow-ups and digests may use. */
  nonTransactionalCap: number | null;
  usage: WarmupUsageView[];
  schedule: { steps: { day: number; cap: number }[]; unlimitedFromDay: number };
  isDefaultSchedule: boolean;
}

const MAX_DMARC_DAYS = 90;
const DEFAULT_DMARC_DAYS = 30;

/** `GET /email/domains/:id/dmarc?days=30`. */
export const dmarcSummaryQuerySchema = z.strictObject({
  days: z.coerce.number().int().min(1).max(MAX_DMARC_DAYS).default(DEFAULT_DMARC_DAYS),
});
