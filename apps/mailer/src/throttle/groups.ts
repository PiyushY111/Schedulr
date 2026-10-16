/** Big mailbox providers share limits across their domains; everyone else is per domain. */
export type ThrottleGroup = 'google' | 'microsoft' | 'yahoo' | `domain:${string}`;

const GOOGLE_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
const MICROSOFT_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com']);
const YAHOO_DOMAINS = new Set(['yahoo.com', 'ymail.com', 'rocketmail.com']);

const endsWith = (host: string, suffix: string) => host === suffix || host.endsWith(`.${suffix}`);

/** The group of a recipient, by domain first and then by its MX host (Workspace, Microsoft 365). */
export function throttleGroup(domain: string, mxHost?: string): ThrottleGroup {
  const d = domain.toLowerCase();
  const mx = mxHost?.toLowerCase().replace(/\.$/, '') ?? '';
  if (GOOGLE_DOMAINS.has(d) || endsWith(mx, 'google.com') || endsWith(mx, 'googlemail.com'))
    return 'google';
  if (
    MICROSOFT_DOMAINS.has(d) ||
    endsWith(mx, 'protection.outlook.com') ||
    endsWith(mx, 'outlook.com')
  ) {
    return 'microsoft';
  }
  if (YAHOO_DOMAINS.has(d) || endsWith(mx, 'yahoodns.net')) return 'yahoo';
  return `domain:${d}`;
}

/** Messages per minute (Phase 7 M4 defaults). */
export const DEFAULT_RATES = { google: 20, microsoft: 10, yahoo: 10, other: 30 } as const;
export type ThrottleRates = Record<keyof typeof DEFAULT_RATES, number>;

export function rateFor(group: ThrottleGroup, rates: ThrottleRates): number {
  return group.startsWith('domain:')
    ? rates.other
    : rates[group as Exclude<keyof ThrottleRates, 'other'>];
}

/** Defaults with overrides from MAILER_THROTTLE_JSON (unknown keys and bad values ignored). */
export function parseRates(json: string | undefined): ThrottleRates {
  if (json === undefined) return { ...DEFAULT_RATES };
  const parsed: unknown = JSON.parse(json);
  const overrides =
    typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const rates: ThrottleRates = { ...DEFAULT_RATES };
  for (const key of Object.keys(DEFAULT_RATES) as (keyof ThrottleRates)[]) {
    const value = overrides[key];
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) rates[key] = value;
  }
  return rates;
}
