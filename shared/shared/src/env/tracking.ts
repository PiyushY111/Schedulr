import { z } from 'zod';

import { booleanString, optional } from './parsers';

/**
 * Phase 10 M8: optional open/click tracking. EMAIL_TRACKING_ENABLED is the feature flag (off by
 * default): with it off no message is tracked whatever the owner's per-category settings say.
 * EMAIL_TRACKING_SECRET signs the pixel and link tokens (worker signs, API verifies); during a
 * rotation the old key moves to EMAIL_TRACKING_SECRET_PREVIOUS so mail already sent keeps working.
 */
export const DEV_EMAIL_TRACKING_SECRET = 'dev-only-tracking-secret-never-use-in-production-00';

const MIN_SECRET_LENGTH = 32;
const MAX_RETENTION_DAYS = 365;
const DEFAULT_RETENTION_DAYS = 30;
const secret = optional(z.string().min(MIN_SECRET_LENGTH));

/** API (verifies; the flag tells the settings page whether tracking is available) and worker. */
export const trackingShape = {
  EMAIL_TRACKING_ENABLED: booleanString.default(false),
  EMAIL_TRACKING_SECRET: secret,
  EMAIL_TRACKING_SECRET_PREVIOUS: secret,
};

/** Worker: days HTML/text bodies are kept (D7); 0 = drop them once the message is settled. */
export const retentionShape = {
  EMAIL_BODY_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_RETENTION_DAYS)
    .default(DEFAULT_RETENTION_DAYS),
};

interface TrackingInput {
  NODE_ENV: string;
  EMAIL_TRACKING_ENABLED: boolean;
  EMAIL_TRACKING_SECRET?: string | undefined;
}

/** Production signs with its own key; without one, tracking cannot be turned on. */
export function refineTracking(env: TrackingInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production' || !env.EMAIL_TRACKING_ENABLED) return;
  if (env.EMAIL_TRACKING_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_TRACKING_SECRET'],
      message: 'Required in production when EMAIL_TRACKING_ENABLED is true',
    });
  }
}

/** Outside production a fixed dev key; production keeps it unset unless configured. */
export const withTrackingDefault = <Env extends TrackingInput>(env: Env) => ({
  ...env,
  EMAIL_TRACKING_SECRET:
    env.EMAIL_TRACKING_SECRET ??
    (env.NODE_ENV === 'production' ? undefined : DEV_EMAIL_TRACKING_SECRET),
});
