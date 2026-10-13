import type { DomainCheckView, DomainRecordView, EmailDomainView } from '@scheduler/shared';

/**
 * Which stored check row speaks for a DNS record (Phase 10 M10 records table). The mailer host A
 * record has none (the PTR and MX rows cover it).
 */
export function checkNameFor(record: DomainRecordView, domain: EmailDomainView): string | null {
  const name = record.name.toLowerCase();
  if (record.type === 'PTR') return 'ptr';
  if (record.type === 'MX') return 'mx';
  if (record.type !== 'TXT') return null;
  if (name.startsWith('_dmarc.')) return 'dmarc';
  if (name.startsWith('_mta-sts.')) return 'mta-sts';
  if (name.startsWith('_smtp._tls.')) return 'tls-rpt';
  if (name.includes('._domainkey.')) {
    const selector = name.slice(0, name.indexOf('._domainkey.'));
    const key = domain.dkimKeys.find((k) => k.selector.toLowerCase() === selector);
    if (key?.status === 'PENDING_DNS') return 'dkim-rotation';
    if (key === undefined) return 'dkim-ed25519';
    return 'dkim';
  }
  if (name === domain.returnPathDomain.toLowerCase()) return 'spf-return-path';
  if (name === domain.domain.toLowerCase()) return 'spf';
  return null;
}

export const checkByName = (checks: readonly DomainCheckView[], name: string | null) =>
  name === null ? undefined : checks.find((check) => check.name === name);

/** The first https link in a check detail (blocklist rows end with their delisting page). */
export const linkIn = (detail: string): string | null =>
  /https:\/\/[^\s)]+/.exec(detail)?.[0]?.replace(/[.,]$/, '') ?? null;
