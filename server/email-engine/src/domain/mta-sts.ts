import { guarded, lookup, normaliseHost, parseTags, result, txtRecords } from './dns-check';
import type { CheckDeps, CheckResult } from './dns-check';

/**
 * Phase 10 M9: MTA-STS (RFC 8461) and TLS-RPT (RFC 8460) for a sending domain. Both protect mail
 * *to* the domain, so they are optional hardening: missing → warn, misconfigured → fail.
 */
export type MtaStsMode = 'testing' | 'enforce' | 'none';
export const MTA_STS_MODES: readonly MtaStsMode[] = ['testing', 'enforce', 'none'];

/** RFC 8461 recommends weeks; less than a day defeats the cache that makes it work. */
export const MTA_STS_MIN_MAX_AGE = 86_400;
export const MTA_STS_DEFAULT_MAX_AGE = 604_800;

export interface MtaStsPolicy {
  version: string;
  mode: MtaStsMode;
  mx: string[];
  maxAge: number;
}

/** Raised by the HTTPS policy fetcher (mailer) with a reason fit for the check detail. */
export class MtaStsFetchError extends Error {
  override readonly name = 'MtaStsFetchError';
}

export interface MtaStsDeps extends CheckDeps {
  /** GET https://mta-sts.<domain>/.well-known/mta-sts.txt (strict TLS, no redirects, size cap). */
  fetchPolicy: (domain: string) => Promise<string>;
}

export const mtaStsRecordName = (domain: string) => `_mta-sts.${domain}`;
export const tlsRptRecordName = (domain: string) => `_smtp._tls.${domain}`;
export const mtaStsPolicyUrl = (domain: string) =>
  `https://mta-sts.${domain}/.well-known/mta-sts.txt`;

export function renderMtaStsPolicy({ mode, mx, maxAge }: Omit<MtaStsPolicy, 'version'>): string {
  const lines = ['version: STSv1', `mode: ${mode}`, ...mx.map((host) => `mx: ${host}`)];
  return `${[...lines, `max_age: ${String(maxAge)}`].join('\r\n')}\r\n`;
}

const isMode = (value: string): value is MtaStsMode =>
  (MTA_STS_MODES as readonly string[]).includes(value);

export function parseMtaStsPolicy(text: string): {
  policy: MtaStsPolicy | null;
  problems: string[];
} {
  const fields = new Map<string, string[]>();
  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    fields.set(key, [...(fields.get(key) ?? []), line.slice(colon + 1).trim()]);
  }
  const problems: string[] = [];
  const version = fields.get('version')?.[0] ?? '';
  const mode = fields.get('mode')?.[0] ?? '';
  const maxAge = fields.get('max_age')?.[0];
  const mx = fields.get('mx') ?? [];
  if (version !== 'STSv1') problems.push('version must be STSv1');
  if (!isMode(mode)) problems.push('mode must be testing, enforce or none');
  if (maxAge === undefined || !/^\d{1,10}$/.test(maxAge)) problems.push('max_age is missing');
  if (mode !== 'none' && mx.length === 0) problems.push('no mx: lines');
  if (problems.length > 0 || !isMode(mode)) return { policy: null, problems };
  return { policy: { version, mode, mx, maxAge: Number(maxAge) }, problems };
}

/** RFC 8461 §4.1: `*.example.com` matches exactly one extra leftmost label. */
export function mxPatternMatches(pattern: string, host: string): boolean {
  const p = normaliseHost(pattern);
  const h = normaliseHost(host);
  if (!p.startsWith('*.')) return p === h;
  const dot = h.indexOf('.');
  return dot > 0 && h.slice(dot + 1) === p.slice(2);
}

export function checkMtaSts(domain: string, deps: MtaStsDeps): Promise<CheckResult> {
  return guarded('mta-sts', async () => {
    const name = mtaStsRecordName(domain);
    const record = (await txtRecords(deps, name)).find((value) => /^v=STSv1\s*(;|$)/i.test(value));
    if (record === undefined) return result('mta-sts', 'warn', `no MTA-STS record at ${name}`);
    if (!parseTags(record).has('id')) return result('mta-sts', 'fail', `${name} has no id=`);
    let text: string;
    try {
      text = await deps.fetchPolicy(domain);
    } catch (err) {
      if (!(err instanceof MtaStsFetchError)) throw err;
      return result('mta-sts', 'fail', `${mtaStsPolicyUrl(domain)}: ${err.message}`);
    }
    const { policy, problems } = parseMtaStsPolicy(text);
    if (policy === null) return result('mta-sts', 'fail', `policy: ${problems.join('; ')}`);
    const hosts = (await lookup<{ exchange: string }>(deps, domain, 'MX')).map((mx) => mx.exchange);
    const uncovered = hosts.filter(
      (host) => !policy.mx.some((pattern) => mxPatternMatches(pattern, host)),
    );
    if (policy.mode !== 'none' && uncovered.length > 0) {
      return result('mta-sts', 'fail', `policy mx does not cover ${uncovered.join(', ')}`);
    }
    if (policy.maxAge < MTA_STS_MIN_MAX_AGE) {
      return result('mta-sts', 'warn', `max_age ${String(policy.maxAge)} is under one day`);
    }
    return result('mta-sts', 'pass', `mode=${policy.mode}, max_age=${String(policy.maxAge)}`);
  });
}

export function checkTlsRpt(domain: string, deps: CheckDeps): Promise<CheckResult> {
  return guarded('tls-rpt', async () => {
    const name = tlsRptRecordName(domain);
    const record = (await txtRecords(deps, name)).find((value) =>
      /^v=TLSRPTv1\s*(;|$)/i.test(value),
    );
    if (record === undefined) return result('tls-rpt', 'warn', `no TLS-RPT record at ${name}`);
    const rua = parseTags(record).get('rua') ?? '';
    if (!/^(mailto:|https:)/i.test(rua)) return result('tls-rpt', 'fail', `${name} has no rua=`);
    return result('tls-rpt', 'pass', `rua=${rua}`);
  });
}
