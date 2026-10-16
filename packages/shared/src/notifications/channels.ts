import { z } from 'zod';

/** The booking changes the owner is notified about (Phase 10 M4/M5). */
export const NOTIFICATION_KINDS = ['created', 'rescheduled', 'cancelled'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

const channelSchema = z.strictObject({ email: z.boolean(), push: z.boolean() });
export type NotificationChannel = z.infer<typeof channelSchema>;

/** `NotificationPreference.channels`: per kind, whether the owner gets an email and a push. */
export const notificationChannelsSchema = z.strictObject({
  created: channelSchema,
  rescheduled: channelSchema,
  cancelled: channelSchema,
});
export type NotificationChannels = z.infer<typeof notificationChannelsSchema>;

const ON: NotificationChannel = { email: true, push: true };

/** Everything on: what an owner without a preferences row gets. */
export const DEFAULT_NOTIFICATION_CHANNELS: NotificationChannels = {
  created: ON,
  rescheduled: ON,
  cancelled: ON,
};

const storedSchema = z.object({
  created: channelSchema.partial().optional(),
  rescheduled: channelSchema.partial().optional(),
  cancelled: channelSchema.partial().optional(),
});

/**
 * A stored row → full channels. Missing kinds or fields read as the default (on); JSON that does
 * not parse at all reads as the defaults, so a bad row never silences notifications.
 */
export function parseStoredChannels(json: unknown): NotificationChannels {
  const parsed = storedSchema.safeParse(json);
  if (!parsed.success) return DEFAULT_NOTIFICATION_CHANNELS;
  const stored = parsed.data;
  const merge = (kind: NotificationKind): NotificationChannel => ({
    email: stored[kind]?.email ?? DEFAULT_NOTIFICATION_CHANNELS[kind].email,
    push: stored[kind]?.push ?? DEFAULT_NOTIFICATION_CHANNELS[kind].push,
  });
  return {
    created: merge('created'),
    rescheduled: merge('rescheduled'),
    cancelled: merge('cancelled'),
  };
}

/** Whether a booking change of `kind` should reach the owner's browsers. */
export const pushEnabledFor = (stored: unknown, kind: NotificationKind): boolean =>
  parseStoredChannels(stored)[kind].push;
