/** Where a recipient's mailbox lives, for stats and alerts (Phase 10 M7). */
export const PROVIDER_GROUPS = ['gmail', 'outlook', 'yahoo', 'apple', 'other'] as const;
export type ProviderGroup = (typeof PROVIDER_GROUPS)[number];

const BY_DOMAIN: Readonly<Record<string, ProviderGroup>> = {
  'gmail.com': 'gmail',
  'googlemail.com': 'gmail',
  'outlook.com': 'outlook',
  'hotmail.com': 'outlook',
  'live.com': 'outlook',
  'msn.com': 'outlook',
  'yahoo.com': 'yahoo',
  'ymail.com': 'yahoo',
  'rocketmail.com': 'yahoo',
  'aol.com': 'yahoo',
  'icloud.com': 'apple',
  'me.com': 'apple',
  'mac.com': 'apple',
};

/** MX host suffixes of hosted mail (Google Workspace, Microsoft 365, Yahoo, iCloud custom domains). */
const BY_MX_SUFFIX: readonly [string, ProviderGroup][] = [
  ['google.com', 'gmail'],
  ['googlemail.com', 'gmail'],
  ['outlook.com', 'outlook'],
  ['yahoodns.net', 'yahoo'],
  ['icloud.com', 'apple'],
];

const endsWith = (host: string, suffix: string) => host === suffix || host.endsWith(`.${suffix}`);

/**
 * The provider group of a recipient (an address or a bare domain): by its domain first, then,
 * for custom domains, by the MX host the mailer delivered to.
 */
export function providerGroupOf(recipient: string, mxHost?: string | null): ProviderGroup {
  const domain = recipient.slice(recipient.lastIndexOf('@') + 1).toLowerCase();
  const byDomain = BY_DOMAIN[domain];
  if (byDomain !== undefined) return byDomain;
  const mx = mxHost?.toLowerCase().replace(/\.$/, '') ?? '';
  if (mx === '') return 'other';
  return BY_MX_SUFFIX.find(([suffix]) => endsWith(mx, suffix))?.[1] ?? 'other';
}
