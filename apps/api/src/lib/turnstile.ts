import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { isTurnstileTestSecret } from '@scheduler/shared/env';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DEFAULT_TIMEOUT_MS = 3_000;

export type TurnstileFailure =
  /** No token was sent (widget not solved, or a script skipped it). */
  | 'missing'
  /** siteverify said no: invalid, expired or already spent. */
  | 'rejected'
  /** Solved on a page that is not ours. */
  | 'hostname'
  /** Solved for another widget action. */
  | 'action'
  /** Timeout, network error, 5xx or a garbled answer: fail closed. */
  | 'unavailable';

export type TurnstileResult =
  { ok: true } | { ok: false; reason: TurnstileFailure; errorCodes?: string[] };

const siteverifySchema = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  action: z.string().optional(),
  'error-codes': z.array(z.string()).optional(),
});

export interface TurnstileVerifierDeps {
  secret: string;
  /** Hostnames our booking pages are served from (WEB_PUBLIC_URL, CORS_ORIGINS). */
  allowedHostnames: readonly string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  idempotencyKey?: () => string;
}

export type VerifyTurnstile = (
  token: string,
  context: { ip: string | undefined; action: string },
) => Promise<TurnstileResult>;

/**
 * Cloudflare Turnstile server-side validation. Tokens are single-use and expire after 300 s;
 * siteverify is the only authority. Never throws: every problem is a failed result.
 */
export function createTurnstileVerifier({
  secret,
  allowedHostnames,
  fetch: fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  idempotencyKey = randomUUID,
}: TurnstileVerifierDeps): VerifyTurnstile {
  // Test secrets answer for "example.com" with no action: only success is meaningful.
  const checkOrigin = !isTurnstileTestSecret(secret);

  return async (token, { ip, action }) => {
    if (token === '') return { ok: false, reason: 'missing' };

    const body = new URLSearchParams({
      secret,
      response: token,
      ...(ip === undefined ? {} : { remoteip: ip }),
      idempotency_key: idempotencyKey(),
    });
    let answer: z.infer<typeof siteverifySchema>;
    try {
      const response = await fetchImpl(SITEVERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return { ok: false, reason: 'unavailable' };
      answer = siteverifySchema.parse(await response.json());
    } catch {
      return { ok: false, reason: 'unavailable' };
    }

    if (!answer.success) {
      return { ok: false, reason: 'rejected', errorCodes: answer['error-codes'] ?? [] };
    }
    if (checkOrigin && !allowedHostnames.includes(answer.hostname ?? '')) {
      return { ok: false, reason: 'hostname' };
    }
    if (checkOrigin && answer.action !== action) return { ok: false, reason: 'action' };
    return { ok: true };
  };
}

/**
 * Hostnames a booking page is served from: Turnstile tokens solved elsewhere are refused. Phase
 * 12: the embed site's too, since an embedded booking form runs the check there.
 */
export function bookingPageHostnames(env: {
  WEB_PUBLIC_URL: string;
  CORS_ORIGINS: readonly string[];
  EMBED_PUBLIC_URL?: string | undefined;
}): string[] {
  const urls = [
    env.WEB_PUBLIC_URL,
    ...env.CORS_ORIGINS,
    ...(env.EMBED_PUBLIC_URL === undefined ? [] : [env.EMBED_PUBLIC_URL]),
  ];
  return [...new Set(urls.map((url) => new URL(url).hostname))];
}
