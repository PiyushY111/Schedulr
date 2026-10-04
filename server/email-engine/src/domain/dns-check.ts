import { dkimRecordName, dmarcRecordName, reverseDnsName } from './dns-records';

/**
 * Verifies what a sending domain has live in DNS (Phase 7 M8, `domain:check`). DNS and SPF
 * evaluation are injected: the mailer passes node:dns and mailauth, tests pass a fake zone.
 */

export type CheckName =
  'spf' | 'spf-return-path' | 'dkim' | 'dkim-ed25519' | 'dmarc' | 'mx' | 'ptr' | 'self-test';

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
}

/** p=none is fine while reports are collected; after this the ramp-up should have moved on. */
export const DMARC_NONE_GRACE_DAYS = 30;

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA']);
const SEVERITY: Record<CheckStatus, number> = { pass: 0, warn: 1, fail: 2 };

const result = (check: CheckName, status: CheckStatus, detail: string): CheckResult => ({
  check,
  status,
  detail,
});

/** Resolves, treating NXDOMAIN / no data as an empty answer. Other errors propagate. */
async function lookup<T>(deps: CheckDeps, name: string, rrtype: 'TXT' | 'MX' | 'A' | 'PTR') {
  try {
    return (await deps.resolve(name, rrtype)) as T[];
  } catch (err) {
    if (NOT_FOUND.has((err as { code?: string }).code ?? '')) return [];
    throw err;
  }
}

/** TXT strings of one record are concatenated without spaces (RFC 7208 §3.3, RFC 6376 §3.6.2.2). */
const txtRecords = async (deps: CheckDeps, name: string) =>
  (await lookup<string[]>(deps, name, 'TXT')).map((chunks) => chunks.join(''));

/** `k=v; k=v` tag lists (DKIM, DMARC). */
function parseTags(record: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const part of record.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) tags.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  return tags;
}

const normaliseHost = (host: string) => host.toLowerCase().replace(/\.$/, '');

/** Turns a DNS error into a failed row so one broken lookup does not hide the others. */
async function guarded(check: CheckName, run: () => Promise<CheckResult>): Promise<CheckResult> {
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
    const record = (await txtRecords(deps, name)).find((value) => /(^|;)\s*p=/i.test(value));
    if (record === undefined) return result(key.label, 'fail', `no DKIM key at ${name}`);
    const published = (parseTags(record).get('p') ?? '').replace(/\s+/g, '');
    if (published === '') return result(key.label, 'fail', `${name} has an empty (revoked) key`);
    if (published !== key.publicKey) {
      return result(key.label, 'fail', `${name} does not match the stored key`);
    }
    return result(key.label, 'pass', name);
  });
}

export function checkDmarc(
  domain: string,
  domainAgeDays: number,
  deps: CheckDeps,
): Promise<CheckResult> {
  return guarded('dmarc', async () => {
    const name = dmarcRecordName(domain);
    const record = (await txtRecords(deps, name)).find((value) => /^v=DMARC1\s*(;|$)/i.test(value));
    if (record === undefined) return result('dmarc', 'fail', `no DMARC record at ${name}`);
    const policy = parseTags(record).get('p')?.toLowerCase();
    if (policy === undefined) return result('dmarc', 'fail', `${name} has no p= policy`);
    if (policy === 'none' && domainAgeDays >= DMARC_NONE_GRACE_DAYS) {
      return result(
        'dmarc',
        'warn',
        `p=none after ${String(domainAgeDays)} days: move to quarantine`,
      );
    }
    return result('dmarc', 'pass', record);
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
    checkDmarc(input.domain, input.domainAgeDays, deps),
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
