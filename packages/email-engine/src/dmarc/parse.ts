import { isIP } from 'node:net';

import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';

import { DmarcReportError } from './errors';

export interface DmarcPublishedPolicy {
  p: string;
  sp?: string;
  pct?: number;
  adkim?: string;
  aspf?: string;
}

/** One `<record>`: DMARC-evaluated (aligned) results, as stored in DmarcRecord. */
export interface DmarcRow {
  sourceIp: string;
  count: number;
  disposition: string;
  dkim: string;
  spf: string;
  headerFrom: string;
}

export interface DmarcAggregateReport {
  orgName: string;
  reportId: string;
  domain: string;
  /** Epoch ms. */
  begin: number;
  end: number;
  policy: DmarcPublishedPolicy;
  records: DmarcRow[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** Entity processing is off in the parser (no DTD at all); only the five XML ones are decoded. */
const decode = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|apos);/g, (_m, name: string) => ENTITIES[name] ?? '');

const text = z
  .union([z.string(), z.number()])
  .transform((value) => decode(String(value)).trim())
  .pipe(z.string().min(1));
const optionalText = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v) => (v === undefined ? undefined : decode(String(v)).trim().toLowerCase()));
const epochSeconds = text
  .transform(Number)
  .pipe(z.number().int().nonnegative())
  .transform((s) => s * 1000);

const reportSchema = z.object({
  report_metadata: z.object({
    org_name: text,
    report_id: text,
    date_range: z.object({ begin: epochSeconds, end: epochSeconds }),
  }),
  policy_published: z.object({
    domain: text.transform((d) => d.toLowerCase()),
    p: text.transform((p) => p.toLowerCase()),
    sp: optionalText,
    pct: optionalText,
    adkim: optionalText,
    aspf: optionalText,
  }),
  record: z.array(z.unknown()).default([]),
});

const recordSchema = z.object({
  row: z.object({
    source_ip: text.refine((ip) => isIP(ip) !== 0),
    count: text.transform(Number).pipe(z.number().int().min(0)),
    policy_evaluated: z.object({
      disposition: text.transform((v) => v.toLowerCase()),
      dkim: optionalText,
      spf: optionalText,
    }),
  }),
  identifiers: z.object({ header_from: text.transform((v) => v.toLowerCase()) }),
});

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  processEntities: false,
  parseTagValue: false,
  isArray: (name) => name === 'record',
});

function toRow(raw: unknown): DmarcRow | null {
  const parsed = recordSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { row, identifiers } = parsed.data;
  return {
    sourceIp: row.source_ip,
    count: row.count,
    disposition: row.policy_evaluated.disposition,
    dkim: row.policy_evaluated.dkim ?? 'none',
    spf: row.policy_evaluated.spf ?? 'none',
    headerFrom: identifiers.header_from,
  };
}

/**
 * Phase 10 M10: an aggregate report (RFC 7489 appendix C) → typed report. A DOCTYPE is refused
 * before parsing (XXE / entity expansion); records that do not validate are skipped.
 */
export function parseDmarcReport(xml: string): DmarcAggregateReport {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DmarcReportError('DOCTYPE is not allowed');
  let document: unknown;
  try {
    document = parser.parse(xml);
  } catch (error) {
    throw new DmarcReportError(`not well-formed XML: ${(error as Error).message}`);
  }
  const feedback = (document as { feedback?: unknown } | null)?.feedback;
  const parsed = reportSchema.safeParse(feedback);
  if (!parsed.success) throw new DmarcReportError('not a DMARC aggregate report');
  const { report_metadata: meta, policy_published: published } = parsed.data;
  const pct = published.pct === undefined ? undefined : Number(published.pct);
  const policy: DmarcPublishedPolicy = {
    p: published.p,
    ...(published.sp === undefined ? {} : { sp: published.sp }),
    ...(pct === undefined || Number.isNaN(pct) ? {} : { pct }),
    ...(published.adkim === undefined ? {} : { adkim: published.adkim }),
    ...(published.aspf === undefined ? {} : { aspf: published.aspf }),
  };
  return {
    orgName: meta.org_name,
    reportId: meta.report_id,
    domain: published.domain,
    begin: meta.date_range.begin,
    end: meta.date_range.end,
    policy,
    records: parsed.data.record.map(toRow).filter((row): row is DmarcRow => row !== null),
  };
}
