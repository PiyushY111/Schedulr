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
