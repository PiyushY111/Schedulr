import type { AlertSignals } from '@scheduler/email-engine';

/** `EmailDomain.checks`: `{ [check]: { status, detail } }` (Phase 7 `domain:check`, M9 adds more). */
export interface StoredDomainChecks {
  domain: string;
  checks: unknown;
}

const DNS_CHECKS = ['spf', 'spf-return-path', 'dmarc', 'mx', 'ptr'] as const;
const DKIM_CHECKS = ['dkim', 'dkim-ed25519', 'self-test'] as const;
const BLOCKLIST_PREFIX = 'blocklist:';

const statusOf = (checks: Record<string, unknown>, name: string): string | null => {
  const entry = checks[name];
  if (typeof entry !== 'object' || entry === null) return null;
  const { status } = entry as { status?: unknown };
  return typeof status === 'string' ? status : null;
};

/**
 * The DNS, DKIM and blocklist signals from the last stored checks of each sending domain. A
 * failing DKIM record counts as a DKIM failure, not as a DNS one (one alert per problem).
 */
export function domainSignals(
  domains: readonly StoredDomainChecks[],
): Pick<AlertSignals, 'dnsFailing' | 'dkimSelfCheckOk' | 'blocklists'> {
  const dnsFailing: { domain: string; records: string[] }[] = [];
  const blocklists: { zone: string; listed: boolean }[] = [];
  let dkimSelfCheckOk: boolean | null = null;

  for (const { domain, checks } of domains) {
    if (typeof checks !== 'object' || checks === null) continue;
    const stored = checks as Record<string, unknown>;
    const failing = DNS_CHECKS.filter((name) => statusOf(stored, name) === 'fail');
    if (failing.length > 0) dnsFailing.push({ domain, records: [...failing] });
    const dkim = DKIM_CHECKS.map((name) => statusOf(stored, name)).filter((s) => s !== null);
    if (dkim.length > 0) {
      const ok = !dkim.includes('fail');
      dkimSelfCheckOk = dkimSelfCheckOk === false ? false : ok;
    }
    for (const name of Object.keys(stored).filter((key) => key.startsWith(BLOCKLIST_PREFIX))) {
      blocklists.push({
        zone: name.slice(BLOCKLIST_PREFIX.length),
        listed: statusOf(stored, name) === 'fail',
      });
    }
  }
  return { dnsFailing, dkimSelfCheckOk, blocklists };
}
