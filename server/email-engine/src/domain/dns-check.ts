import { createPublicKey } from 'node:crypto';

import { dkimRecordName, dmarcRecordName, reverseDnsName } from './dns-records';
import { countSpfLookups, SPF_LOOKUP_LIMIT } from './spf-lookups';

/**
 * Verifies what a sending domain has live in DNS (Phase 7 M8, `domain:check`). DNS and SPF
 * evaluation are injected: the mailer passes node:dns and mailauth, tests pass a fake zone.
 */

export type CheckName =
  | 'spf'
  | 'spf-return-path'
  | 'dkim'
  | 'dkim-ed25519'
  | 'dmarc'
  | 'mx'
  | 'ptr'
  | 'self-test'
  /** Phase 10 M9 */
  | 'mta-sts'
  | 'tls-rpt'
  | 'dkim-rotation';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface CheckResult {
  check: CheckName;
  status: CheckStatus;
  detail: string;
}

/** `node:dns` Resolver#resolve: TXT → string[][], MX → {exchange, priority}[], A/PTR → string[]. */
export type DnsResolve = (name: string, rrtype: 'TXT' | 'MX' | 'A' | 'PTR') => Promise<unknown>;

/** RFC 7208 check_host() for the mailer IP, returning its result keyword (pass, fail, …). */
export type SpfEvaluator = (input: { domain: string; ip: string; helo: string }) => Promise<string>;

export interface CheckDeps {
  resolve: DnsResolve;
  evaluateSpf: SpfEvaluator;
}

export interface DkimKeyToCheck {
  selector: string;
  publicKey: string;
  label: Extract<CheckName, 'dkim' | 'dkim-ed25519'>;
}

export interface DomainCheckInput {
  domain: string;
  returnPathDomain: string;
  mailerIp: string;
  heloHostname: string;
  dkimKeys: DkimKeyToCheck[];
  /** Days since warm-up started: p=none is expected early, a warning later. */
  domainAgeDays: number;
  /** Phase 10 M9: where DMARC aggregate reports must arrive (M10 ingests them). */
  dmarcRua?: string | undefined;
}

/** p=none is fine while reports are collected; after this the ramp-up should have moved on. */
export const DMARC_NONE_GRACE_DAYS = 30;

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA']);
const SEVERITY: Record<CheckStatus, number> = { pass: 0, warn: 1, fail: 2 };

export const result = (check: CheckName, status: CheckStatus, detail: string): CheckResult => ({
  check,
  status,
  detail,
});

/** Resolves, treating NXDOMAIN / no data as an empty answer. Other errors propagate. */
export async function lookup<T>(deps: CheckDeps, name: string, rrtype: 'TXT' | 'MX' | 'A' | 'PTR') {
  try {
    return (await deps.resolve(name, rrtype)) as T[];
  } catch (err) {
    if (NOT_FOUND.has((err as { code?: string }).code ?? '')) return [];
    throw err;
  }
}

/** TXT strings of one record are concatenated without spaces (RFC 7208 §3.3, RFC 6376 §3.6.2.2). */
export const txtRecords = async (deps: CheckDeps, name: string) =>
  (await lookup<string[]>(deps, name, 'TXT')).map((chunks) => chunks.join(''));

/** `k=v; k=v` tag lists (DKIM, DMARC). */
export function parseTags(record: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const part of record.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) tags.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  return tags;
}

export const normaliseHost = (host: string) => host.toLowerCase().replace(/\.$/, '');

/** Phase 10 M9: below this an RSA key still works but is weak (and some receivers ignore it). */
export const DKIM_MIN_RSA_BITS = 2048;

/** `"v=DKIM1; p=AB" "CD"` (pasted with quotes) → `v=DKIM1; p=ABCD`. */
const unquote = (value: string) =>
  /^\s*"/.test(value) ? value.replace(/"\s*"/g, '').replace(/^\s*"|"\s*$/g, '') : value;

/** Modulus size of a base64 SPKI RSA key; null when it does not parse (the match check decides). */
function rsaModulusBits(spki: string): number | null {
  try {
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyDetails?.modulusLength ?? null;
  } catch {
    return null;
  }
}

/** Turns a DNS error into a failed row so one broken lookup does not hide the others. */
export async function guarded(
  check: CheckName,
  run: () => Promise<CheckResult>,
): Promise<CheckResult> {
  try {
    return await run();
  } catch (err) {
    const code = (err as { code?: string }).code ?? (err as Error).message;
    return result(check, 'fail', `DNS lookup failed (${code})`);
  }
}

export function checkSpf(
  domain: string,
  input: Pick<DomainCheckInput, 'mailerIp' | 'heloHostname'>,
  deps: CheckDeps,
  check: Extract<CheckName, 'spf' | 'spf-return-path'> = 'spf',
): Promise<CheckResult> {
  return guarded(check, async () => {
    const spf = (await txtRecords(deps, domain)).filter((record) => /^v=spf1(\s|$)/i.test(record));
    if (spf.length === 0) return result(check, 'fail', `no SPF record at ${domain}`);
    if (spf.length > 1) {
      return result(
        check,
        'fail',
        `${String(spf.length)} SPF records at ${domain}: merge into one`,
      );
    }
    const [record = ''] = spf;
    const { lookups, problems } = await countSpfLookups(domain, deps.resolve);
    if (problems.length > 0) return result(check, 'fail', `${problems.join('; ')}: "${record}"`);
    if (lookups > SPF_LOOKUP_LIMIT) {
      return result(
        check,
        'fail',
        `${String(lookups)} DNS lookups (limit ${String(SPF_LOOKUP_LIMIT)}): flatten includes`,
      );
    }
    const outcome = await deps.evaluateSpf({
      domain,
      ip: input.mailerIp,
      helo: input.heloHostname,
    });
    if (outcome !== 'pass') {
      return result(check, 'fail', `${input.mailerIp} evaluates to ${outcome}: "${record}"`);
    }
    const all = /\s([+~?-]?)all\s*$/i.exec(record)?.[1];
    if (all === '+' || all === '')
      return result(check, 'fail', `+all authorises everyone: "${record}"`);
    if (all === '~') return result(check, 'warn', `~all (softfail): prefer -all: "${record}"`);
    if (all === '?' || (all === undefined && !/\sredirect=/i.test(record))) {
      return result(check, 'warn', `no -all: other senders stay neutral: "${record}"`);
    }
    return result(check, 'pass', record);
  });
}

export function checkDkim(
  domain: string,
  key: DkimKeyToCheck,
  deps: CheckDeps,
): Promise<CheckResult> {
  return guarded(key.label, async () => {
    const name = dkimRecordName(key.selector, domain);
    const record = (await txtRecords(deps, name))
      .map(unquote)
      .find((value) => /(^|;)\s*p=/i.test(value));
    if (record === undefined) return result(key.label, 'fail', `no DKIM key at ${name}`);
    const tags = parseTags(record);
    const published = (tags.get('p') ?? '').replace(/\s+/g, '');
    if (published === '') return result(key.label, 'fail', `${name} has an empty (revoked) key`);
    if (published !== key.publicKey) {
      return result(key.label, 'fail', `${name} does not match the stored key`);
    }
    if (key.label === 'dkim') {
      const type = (tags.get('k') ?? 'rsa').toLowerCase();
      if (type !== 'rsa')
        return result(key.label, 'fail', `${name} says k=${type}, expected k=rsa`);
      const bits = rsaModulusBits(published);
      if (bits !== null && bits < DKIM_MIN_RSA_BITS) {
        return result(key.label, 'warn', `${name} is a ${String(bits)}-bit key: rotate to 2048`);
      }
    }
    return result(key.label, 'pass', name);
  });
}

const DMARC_RECORD = /^v=DMARC1\s*(;|$)/i;

/** `mailto:a@x,mailto:b@y!10m` → ['a@x', 'b@y'] (size limits dropped). */
const ruaAddresses = (rua: string | undefined): string[] =>
  (rua ?? '')
    .split(',')
    .map((uri) =>
      uri
        .trim()
        .replace(/^mailto:/i, '')
        .replace(/!.*$/, '')
        .toLowerCase(),
    )
    .filter((address) => address.includes('@'));

const isWithin = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * RFC 7489 §7.1: reports to another domain are only sent when that domain publishes
 * `<policy domain>._report._dmarc.<rua domain>` TXT "v=DMARC1".
 */
async function unauthorisedRua(domain: string, addresses: string[], deps: CheckDeps) {
  const external = [...new Set(addresses.map((a) => a.slice(a.indexOf('@') + 1)))].filter(
    (host) => !isWithin(host, domain),
  );
  const missing: string[] = [];
  for (const host of external) {
    const name = `${domain}._report._dmarc.${host}`;
    if (!(await txtRecords(deps, name)).some((value) => DMARC_RECORD.test(value))) {
      missing.push(name);
    }
  }
  return missing;
}

export function checkDmarc(
  domain: string,
  domainAgeDays: number,
  deps: CheckDeps,
  expectedRua?: string,
): Promise<CheckResult> {
  return guarded('dmarc', async () => {
    const name = dmarcRecordName(domain);
    const record = (await txtRecords(deps, name)).find((value) => DMARC_RECORD.test(value));
    if (record === undefined) return result('dmarc', 'fail', `no DMARC record at ${name}`);
    const tags = parseTags(record);
    const policy = tags.get('p')?.toLowerCase();
    if (policy === undefined) return result('dmarc', 'fail', `${name} has no p= policy`);
    const addresses = ruaAddresses(tags.get('rua'));
    const missing = await unauthorisedRua(domain.toLowerCase(), addresses, deps);
    if (missing.length > 0) {
      return result('dmarc', 'fail', `reports cannot be sent: publish ${missing.join(', ')}`);
    }
    if (policy === 'none' && domainAgeDays >= DMARC_NONE_GRACE_DAYS) {
      return result(
        'dmarc',
        'warn',
        `p=none after ${String(domainAgeDays)} days: move to quarantine`,
      );
    }
    if (addresses.length === 0) {
      return result('dmarc', 'warn', `no rua=: no aggregate reports reach anyone`);
    }
    if (expectedRua !== undefined && !addresses.includes(expectedRua.toLowerCase())) {
      return result(
        'dmarc',
        'warn',
        `rua does not include ${expectedRua}: reports are not ingested`,
      );
    }
    const alignment = `adkim=${tags.get('adkim') ?? 'r'}, aspf=${tags.get('aspf') ?? 'r'}`;
    return result('dmarc', 'pass', `p=${policy}, ${alignment}`);
  });
}

export function checkBounceMx(
  input: Pick<DomainCheckInput, 'returnPathDomain' | 'mailerIp'>,
  deps: CheckDeps,
): Promise<CheckResult> {
  return guarded('mx', async () => {
    const mx = await lookup<{ exchange: string }>(deps, input.returnPathDomain, 'MX');
    if (mx.length === 0) return result('mx', 'fail', `no MX at ${input.returnPathDomain}`);
    for (const { exchange } of mx) {
      const addresses = await lookup<string>(deps, exchange, 'A');
      if (addresses.includes(input.mailerIp)) return result('mx', 'pass', normaliseHost(exchange));
    }
    const hosts = mx.map(({ exchange }) => exchange).join(', ');
    return result('mx', 'fail', `MX ${hosts} does not resolve to ${input.mailerIp}`);
  });
}

export function checkPtr(
  input: Pick<DomainCheckInput, 'mailerIp' | 'heloHostname'>,
  deps: CheckDeps,
): Promise<CheckResult> {
  return guarded('ptr', async () => {
    const names = (await lookup<string>(deps, reverseDnsName(input.mailerIp), 'PTR')).map(
      normaliseHost,
    );
    const helo = normaliseHost(input.heloHostname);
    if (names.length === 0) return result('ptr', 'fail', `no PTR for ${input.mailerIp}`);
    if (!names.includes(helo)) {
      return result('ptr', 'fail', `PTR is ${names.join(', ')}, expected ${helo}`);
    }
    const forward = await lookup<string>(deps, helo, 'A');
    if (!forward.includes(input.mailerIp)) {
      return result('ptr', 'fail', `${helo} does not resolve forward to ${input.mailerIp}`);
    }
    return result('ptr', 'pass', `${input.mailerIp} ⇄ ${helo}`);
  });
}

export async function checkDomain(
  input: DomainCheckInput,
  deps: CheckDeps,
): Promise<CheckResult[]> {
  return Promise.all([
    checkSpf(input.domain, input, deps, 'spf'),
    checkSpf(input.returnPathDomain, input, deps, 'spf-return-path'),
    ...input.dkimKeys.map((key) => checkDkim(input.domain, key, deps)),
    checkDmarc(input.domain, input.domainAgeDays, deps, input.dmarcRua),
    checkBounceMx(input, deps),
    checkPtr(input, deps),
  ]);
}

/** The worst status: `domain:check` exits non-zero on any fail. */
export function overallStatus(results: readonly CheckResult[]): CheckStatus {
  return results.reduce<CheckStatus>(
    (worst, { status }) => (SEVERITY[status] > SEVERITY[worst] ? status : worst),
    'pass',
  );
}
