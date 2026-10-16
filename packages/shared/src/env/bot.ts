import { z } from 'zod';

import { booleanString, optional } from './parsers';

/**
 * Phase 8 M2 booking-form bot protection (API only). Turnstile keys come from the Cloudflare
 * dashboard; SIGNING_SECRET is the HMAC key for the signed "form rendered at" timestamp.
 *
 * BOT_PROTECTION_ENABLED defaults to on in production and off elsewhere. Production needs both
 * Turnstile keys unless it is explicitly switched off (an incident escape hatch). Outside
 * production it may run without keys: honeypot and timing checks only.
 *
 * Cloudflare's documented test keys (https://developers.cloudflare.com/turnstile/troubleshooting/testing/):
 * site 1x00000000000000000000AA (passes) / 2x00000000000000000000AB (blocks);
 * secret 1x0000000000000000000000000000000AA (passes) / 2x0000000000000000000000000000000AA
 * (fails) / 3x0000000000000000000000000000000AA (token already spent).
 */
export const DEV_SIGNING_SECRET = 'dev-only-signing-secret-never-use-in-production';

const MIN_SECRET_LENGTH = 32;

/** Cloudflare's documented test secrets (`1x0…0AA` etc.): they accept any token. */
export const isTurnstileTestSecret = (secret: string): boolean => /^[123]x0+AA$/.test(secret);

export const botShape = {
  BOT_PROTECTION_ENABLED: optional(booleanString),
  TURNSTILE_SITE_KEY: optional(z.string().min(1)),
  TURNSTILE_SECRET_KEY: optional(z.string().min(1)),
  SIGNING_SECRET: optional(z.string().min(MIN_SECRET_LENGTH)),
};

interface BotInput {
  NODE_ENV: string;
  BOT_PROTECTION_ENABLED?: boolean | undefined;
  TURNSTILE_SITE_KEY?: string | undefined;
  TURNSTILE_SECRET_KEY?: string | undefined;
  SIGNING_SECRET?: string | undefined;
}

const TURNSTILE_KEYS = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const;

const isEnabled = (env: BotInput) => env.BOT_PROTECTION_ENABLED ?? env.NODE_ENV === 'production';

export function refineBot(env: BotInput, ctx: z.RefinementCtx): void {
  const missing = TURNSTILE_KEYS.filter((key) => env[key] === undefined);
  const production = env.NODE_ENV === 'production';
  const partial = missing.length === 1;
  const requiredNow = production && isEnabled(env) && missing.length > 0;
  if (partial || requiredNow) {
    const message = partial ? 'Set both Turnstile keys, or neither' : 'Required in production';
    for (const key of missing) ctx.addIssue({ code: 'custom', path: [key], message });
  }
  if (
    production &&
    env.TURNSTILE_SECRET_KEY !== undefined &&
    isTurnstileTestSecret(env.TURNSTILE_SECRET_KEY)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['TURNSTILE_SECRET_KEY'],
      message: 'Cloudflare test keys are not allowed in production',
    });
  }
  if (production && env.SIGNING_SECRET === undefined) {
    ctx.addIssue({ code: 'custom', path: ['SIGNING_SECRET'], message: 'Required in production' });
  }
}

export const withBotDefaults = <Env extends BotInput>(env: Env) => ({
  ...env,
  BOT_PROTECTION_ENABLED: isEnabled(env),
  SIGNING_SECRET: env.SIGNING_SECRET ?? DEV_SIGNING_SECRET,
});
