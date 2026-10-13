/**
 * Phase 10 M8: opens and clicks are never exact. Mail proxies fetch the pixel for the reader
 * (Gmail caches it, Apple Mail Privacy Protection fetches every image on delivery) and security
 * gateways follow links before anyone reads the mail. Such hits are still recorded, flagged
 * `approximate` with the reason, so the message log can say how much to trust them.
 */
export const PREFETCH_WINDOW_MS = 2_000;

export type ApproximateReason =
  | 'gmail_image_proxy'
  | 'apple_privacy_proxy'
  | 'yahoo_proxy'
  | 'security_scanner'
  | 'no_user_agent'
  | 'prefetch_on_delivery';

const USER_AGENT_RULES: readonly (readonly [RegExp, ApproximateReason])[] = [
  [/GoogleImageProxy/i, 'gmail_image_proxy'],
  /** Apple's proxy sends exactly this, nothing more. */
  [/^Mozilla\/5\.0$/, 'apple_privacy_proxy'],
  [/YahooMailProxy/i, 'yahoo_proxy'],
  [
    /barracuda|proofpoint|mimecast|safelinks|urldefense|bot\b|bot\/|crawler|spider|scanner/i,
    'security_scanner',
  ],
];

export function approximateReason({
  userAgent,
  sinceSentMs,
}: {
  userAgent: string | undefined;
  /** Time since the message was sent; null when unknown. */
  sinceSentMs: number | null;
}): ApproximateReason | null {
  const agent = userAgent?.trim() ?? '';
  if (agent === '') return 'no_user_agent';
  for (const [pattern, reason] of USER_AGENT_RULES) {
    if (pattern.test(agent)) return reason;
  }
  if (sinceSentMs !== null && sinceSentMs < PREFETCH_WINDOW_MS) return 'prefetch_on_delivery';
  return null;
}
