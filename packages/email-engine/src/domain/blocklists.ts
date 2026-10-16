/**
 * Phase 10 M9 (D9): sending reputation on public DNS blocklists. Pure: the mailer injects an
 * A-record lookup that goes through DNSBL_RESOLVER (big public resolvers are refused by Spamhaus).
 * A refused or failed query is `unknown`, never `listed`, so it can never raise a false alert.
 */
export type ResolveA = (name: string) => Promise<string[]>;

export interface DnsblZone {
  zone: string;
  kind: 'ip' | 'domain';
  delistUrl: string;
}

export const DNSBL_ZONES: readonly DnsblZone[] = [
  { zone: 'zen.spamhaus.org', kind: 'ip', delistUrl: 'https://check.spamhaus.org/' },
  {
    zone: 'b.barracudacentral.org',
    kind: 'ip',
    delistUrl: 'https://www.barracudacentral.org/rbl/removal-request',
  },
  { zone: 'bl.spamcop.net', kind: 'ip', delistUrl: 'https://www.spamcop.net/bl.shtml' },
  { zone: 'psbl.surriel.com', kind: 'ip', delistUrl: 'https://psbl.org/remove' },
  { zone: 'dbl.spamhaus.org', kind: 'domain', delistUrl: 'https://check.spamhaus.org/' },
  { zone: 'multi.surbl.org', kind: 'domain', delistUrl: 'https://surbl.org/surbl-analysis' },
];

export type BlocklistStatus = 'listed' | 'clear' | 'unknown';

export interface BlocklistResult {
  zone: string;
  /** The IP or domain that was looked up. */
  target: string;
  status: BlocklistStatus;
  meaning: string;
  delistUrl: string;
}

const SPAMHAUS_DQS: Record<string, string> = {
  'zen.spamhaus.org': 'zen.dq.spamhaus.net',
  'dbl.spamhaus.org': 'dbl.dq.spamhaus.net',
};

const ZEN_CODES: Record<string, string> = {
  '127.0.0.2': 'SBL (spam source)',
  '127.0.0.3': 'SBL CSS (snowshoe spam)',
  '127.0.0.4': 'XBL (exploited / botnet)',
  '127.0.0.9': 'DROP (hijacked network)',
  '127.0.0.10': 'PBL (ISP says this IP should not send mail directly)',
  '127.0.0.11': 'PBL (Spamhaus says this IP should not send mail directly)',
};
const DBL_CODES: Record<string, string> = {
  '127.0.1.2': 'spam domain',
  '127.0.1.4': 'phishing domain',
  '127.0.1.5': 'malware domain',
  '127.0.1.6': 'botnet C&C domain',
};
const SURBL_BITS: readonly [number, string][] = [
  [8, 'phishing'],
  [16, 'malware'],
  [64, 'abused / spam'],
  [128, 'cracked site'],
];

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA']);

export function dnsblQueryName(
  zone: string,
  target: { ip: string } | { domain: string },
  dqsKey?: string,
): string {
  const base =
    dqsKey !== undefined && SPAMHAUS_DQS[zone] !== undefined
      ? `${dqsKey}.${SPAMHAUS_DQS[zone]}`
      : zone;
  const left =
    'ip' in target
      ? target.ip.split('.').reverse().join('.')
      : target.domain.toLowerCase().replace(/\.$/, '');
  return `${left}.${base}`;
}

function surblMeaning(code: string): string | null {
  const last = Number(code.split('.')[3]);
  const meanings = SURBL_BITS.filter(([bit]) => (last & bit) !== 0).map(([, label]) => label);
  return meanings.length === 0 ? null : meanings.join(', ');
}

/** One zone's answer → listed / unknown, with what the code means. */
export function interpretDnsbl(
  zone: string,
  addresses: readonly string[],
): { status: BlocklistStatus; meaning: string } {
  const [code = ''] = addresses;
  if (!code.startsWith('127.')) {
    return {
      status: 'unknown',
      meaning: `unexpected answer ${code} (resolver rewriting NXDOMAIN?)`,
    };
  }
  if (code.startsWith('127.255.255.')) {
    return { status: 'unknown', meaning: `query refused (${code}): use a non-public resolver` };
  }
  if (zone === 'multi.surbl.org') {
    const meaning = surblMeaning(code);
    return meaning === null
      ? { status: 'unknown', meaning: `query refused (${code})` }
      : { status: 'listed', meaning };
  }
  const meaning = ZEN_CODES[code] ?? DBL_CODES[code];
  return { status: 'listed', meaning: meaning ?? `listed (${code})` };
}

async function queryZone(
  zone: DnsblZone,
  target: { ip: string; domain: string },
  resolve: ResolveA,
  dqsKey: string | undefined,
): Promise<BlocklistResult> {
  const subject = zone.kind === 'ip' ? { ip: target.ip } : { domain: target.domain };
  const base = {
    zone: zone.zone,
    target: zone.kind === 'ip' ? target.ip : target.domain,
    delistUrl: zone.delistUrl,
  };
  try {
    const answer = await resolve(dnsblQueryName(zone.zone, subject, dqsKey));
    return { ...base, ...interpretDnsbl(zone.zone, answer) };
  } catch (err) {
    const code = (err as { code?: string }).code ?? (err as Error).message;
    if (NOT_FOUND.has(code)) return { ...base, status: 'clear', meaning: 'not listed' };
    return { ...base, status: 'unknown', meaning: `lookup failed (${code})` };
  }
}

export function checkBlocklists(
  target: { ip: string; domain: string },
  resolve: ResolveA,
  options: { dqsKey?: string | undefined } = {},
): Promise<BlocklistResult[]> {
  return Promise.all(DNSBL_ZONES.map((zone) => queryZone(zone, target, resolve, options.dqsKey)));
}

const STORED_STATUS: Record<BlocklistStatus, 'pass' | 'warn' | 'fail'> = {
  clear: 'pass',
  unknown: 'warn',
  listed: 'fail',
};

/** `EmailDomain.checks` entries (`blocklist:<zone>`): `fail` = listed, which M7 alerts on. */
export function blocklistChecks(
  results: readonly BlocklistResult[],
): Record<string, { status: 'pass' | 'warn' | 'fail'; detail: string }> {
  return Object.fromEntries(
    results.map(({ zone, target, status, meaning, delistUrl }) => [
      `blocklist:${zone}`,
      {
        status: STORED_STATUS[status],
        detail:
          status === 'listed'
            ? `${target} listed: ${meaning}. Delist: ${delistUrl}`
            : `${target}: ${meaning}`,
      },
    ]),
  );
}
