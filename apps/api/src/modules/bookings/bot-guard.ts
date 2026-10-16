import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { BOOKING_TURNSTILE_ACTION, botCheckSchema } from '@scheduler/shared';
import type { PublicBotCheck } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { ValidationError } from '../../lib/errors';
import type { TurnstileFailure, VerifyTurnstile } from '../../lib/turnstile';

/** A human needs at least this long between seeing the form and submitting it. */
export const MIN_FILL_MS = 3_000;
/** Older forms must be reloaded (a fresh token comes with the event page). */
export const MAX_FORM_AGE_MS = 2 * 60 * 60 * 1000;

const TOKEN_VERSION = 'v1';
const IP_HASH_CHARS = 16;
/** Never says which check failed: that would teach a bot what to fix. */
const GENERIC_MESSAGE = 'Please try again';

type GuardFailure =
  'malformed' | 'honeypot' | 'form-token' | 'too-fast' | 'too-old' | TurnstileFailure;

export interface BotGuardCheck {
  /** The `bot` member of the booking body (unvalidated). */
  bot: unknown;
  username: string;
  slug: string;
  ip: string | undefined;
}

export interface BotGuard {
  /** What the event page hands the booking form; null when bot protection is off. */
  challengeFor(username: string, slug: string): PublicBotCheck | null;
  /** Throws a generic 400 for anything that looks automated; resolves for a human. */
  check(input: BotGuardCheck): Promise<void>;
}

export interface BotGuardDeps {
  /** SIGNING_SECRET: HMAC key for the form token. */
  secret: string;
  /** Null when Turnstile keys are not configured (development): honeypot + timing only. */
  turnstile: { siteKey: string; verify: VerifyTurnstile } | null;
  clock: Clock;
  logger: {
    info(fields: object, message: string): void;
    warn(fields: object, message: string): void;
  };
}

/**
 * Multi-user: the sign-up form's scope. Usernames are never empty, so its form tokens can never
 * be replayed on a booking page, or a booking page's on sign-up.
 */
export const SIGNUP_BOT_SCOPE = { username: '', slug: 'signup' } as const;

const eventId = (username: string, slug: string) =>
  `${username.toLowerCase()}/${slug.toLowerCase()}`;

const hashIp = (ip: string | undefined) =>
  createHash('sha256')
    .update(ip ?? 'unknown')
    .digest('hex')
    .slice(0, IP_HASH_CHARS);

/** Phase 8 M2: honeypot, signed render time, then Turnstile (the only network call, last). */
export function createBotGuard({ secret, turnstile, clock, logger }: BotGuardDeps): BotGuard {
  const mac = (event: string, issuedAt: number) =>
    createHmac('sha256', secret)
      .update(`${event}.${String(issuedAt)}`)
      .digest('base64url');

  /** `v1.<issuedAtMs>.<hmac(event.issuedAt)>`: bound to one event page, unforgeable. */
  const formTokenFor = (event: string, issuedAt: number) =>
    `${TOKEN_VERSION}.${String(issuedAt)}.${mac(event, issuedAt)}`;

  function formTokenFailure(token: string | undefined, event: string): GuardFailure | null {
    const [version, issued = '', signature = ''] = (token ?? '').split('.');
    const issuedAt = Number(issued);
    if (version !== TOKEN_VERSION || !Number.isSafeInteger(issuedAt)) return 'form-token';
    const expected = Buffer.from(mac(event, issuedAt));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return 'form-token';
    }
    const age = clock.now() - issuedAt;
    if (age < MIN_FILL_MS) return 'too-fast';
    if (age > MAX_FORM_AGE_MS) return 'too-old';
    return null;
  }

  async function failureOf({
    bot,
    username,
    slug,
    ip,
  }: BotGuardCheck): Promise<GuardFailure | null> {
    const parsed = botCheckSchema.safeParse(bot ?? {});
    if (!parsed.success) return 'malformed';
    const { website, formToken, turnstileToken } = parsed.data;
    if (website !== undefined && website.trim() !== '') return 'honeypot';
    const timing = formTokenFailure(formToken, eventId(username, slug));
    if (timing !== null) return timing;
    if (turnstile === null) return null;
    const result = await turnstile.verify(turnstileToken ?? '', {
      ip,
      action: BOOKING_TURNSTILE_ACTION,
    });
    return result.ok ? null : result.reason;
  }

  return {
    challengeFor(username, slug) {
      return {
        turnstileSiteKey: turnstile?.siteKey ?? null,
        formToken: formTokenFor(eventId(username, slug), clock.now()),
      };
    },

    async check(input) {
      const reason = await failureOf(input);
      if (reason === null) return;
      const ipHash = hashIp(input.ip);
      if (reason === 'unavailable') {
        logger.warn(
          { metric: 'bot_guard.siteverify_unavailable', botGuard: { reason, ipHash } },
          'Turnstile siteverify unavailable; booking refused (fail closed)',
        );
      } else {
        logger.info({ botGuard: { reason, ipHash } }, 'Booking refused by bot guard');
      }
      throw new ValidationError(GENERIC_MESSAGE);
    },
  };
}

/** BOT_PROTECTION_ENABLED=false: no challenge, every request passes. */
export const disabledBotGuard: BotGuard = {
  challengeFor: () => null,
  check: () => Promise.resolve(),
};
