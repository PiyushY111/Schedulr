import { z } from 'zod';

/**
 * Phase 10 M8 (D6): which kinds of email get open/click tracking. Account mail (verify/reset),
 * delivery alerts and test sends are never tracked and have no setting.
 */
export const TRACKABLE_EMAIL_CATEGORIES = ['TRANSACTIONAL', 'REMINDER', 'DIGEST'] as const;
export type TrackableEmailCategory = (typeof TRACKABLE_EMAIL_CATEGORIES)[number];

/** API shape: one switch per category. */
export const emailTrackingSchema = z.strictObject({
  TRANSACTIONAL: z.boolean(),
  REMINDER: z.boolean(),
  DIGEST: z.boolean(),
});
export type EmailTrackingSettings = z.infer<typeof emailTrackingSchema>;

/** Off for every category until the owner opts in. */
export const DEFAULT_EMAIL_TRACKING: EmailTrackingSettings = {
  TRANSACTIONAL: false,
  REMINDER: false,
  DIGEST: false,
};

const storedEntry = z.object({ tracking: z.boolean() }).optional();
const storedSchema = z.object({
  TRANSACTIONAL: storedEntry,
  REMINDER: storedEntry,
  DIGEST: storedEntry,
});

/** The `email_tracking` column (`{ CATEGORY: { tracking } }`) → settings; anything odd reads as off. */
export function parseStoredTracking(json: unknown): EmailTrackingSettings {
  const parsed = storedSchema.safeParse(json);
  if (!parsed.success || Array.isArray(json)) return DEFAULT_EMAIL_TRACKING;
  return {
    TRANSACTIONAL: parsed.data.TRANSACTIONAL?.tracking ?? false,
    REMINDER: parsed.data.REMINDER?.tracking ?? false,
    DIGEST: parsed.data.DIGEST?.tracking ?? false,
  };
}

/** Settings → the stored column shape. */
export const storedTrackingOf = (
  settings: EmailTrackingSettings,
): Record<TrackableEmailCategory, { tracking: boolean }> => ({
  TRANSACTIONAL: { tracking: settings.TRANSACTIONAL },
  REMINDER: { tracking: settings.REMINDER },
  DIGEST: { tracking: settings.DIGEST },
});

export const trackingEnabledFor = (stored: unknown, category: TrackableEmailCategory): boolean =>
  parseStoredTracking(stored)[category];
