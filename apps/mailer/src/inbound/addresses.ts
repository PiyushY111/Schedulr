import { decodeVerp } from '@scheduler/email-engine';

/** Local part of the feedback-loop address registered with Microsoft JMRP / Yahoo CFL (M8). */
export const FEEDBACK_LOOP_LOCAL = 'fbl';

/** Phase 10 M10: aggregate reports (DMARC rua) and TLS reports (TLS-RPT rua). */
export const DMARC_LOCAL = 'dmarc';
export const TLS_RPT_LOCAL = 'tlsrpt';

export type InboundRecipient =
  | { kind: 'verp'; messageId: string }
  | { kind: 'feedback-loop' }
  | { kind: 'dmarc' }
  | { kind: 'tls-rpt' }
  | { kind: 'unknown' };

/**
 * Which of our addresses `address` is: a genuine VERP of one of our return-path domains, the
 * feedback-loop address, or nothing we accept (never relay, never other domains).
 */
export function classifyRecipient(
  address: string,
  returnPathDomains: ReadonlySet<string>,
  verpSecret: string,
): InboundRecipient {
  const at = address.lastIndexOf('@');
  if (at === -1) return { kind: 'unknown' };
  const local = address.slice(0, at).toLowerCase();
  const domain = address.slice(at + 1).toLowerCase();
  if (!returnPathDomains.has(domain)) return { kind: 'unknown' };
  if (local === FEEDBACK_LOOP_LOCAL) return { kind: 'feedback-loop' };
  if (local === DMARC_LOCAL) return { kind: 'dmarc' };
  if (local === TLS_RPT_LOCAL) return { kind: 'tls-rpt' };
  const messageId = decodeVerp(address, domain, verpSecret);
  return messageId === null ? { kind: 'unknown' } : { kind: 'verp', messageId };
}

/** Return-path domains from EmailDomain rows plus the default, refreshed every 5 minutes. */
export function createReturnPathDomains(deps: {
  list: () => Promise<string[]>;
  defaultDomain: string;
  now: () => number;
}): () => Promise<ReadonlySet<string>> {
  const TTL_MS = 5 * 60_000;
  let cached: { domains: ReadonlySet<string>; until: number } | undefined;
  return async () => {
    if (cached !== undefined && cached.until > deps.now()) return cached.domains;
    const domains = new Set(
      [...(await deps.list()), `bounce.${deps.defaultDomain}`].map((d) => d.toLowerCase()),
    );
    cached = { domains, until: deps.now() + TTL_MS };
    return domains;
  };
}
