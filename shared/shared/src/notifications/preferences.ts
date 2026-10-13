import { z } from 'zod';

import { isoWeekdaySchema } from '../schemas/schedule';

import { notificationChannelsSchema } from './channels';
import type { NotificationChannels } from './channels';
import { emailTrackingSchema } from './tracking';
import type { EmailTrackingSettings } from './tracking';

/** `HH:mm` on a 15-minute step (00:00 … 23:45): when a digest goes out, in the owner's zone. */
export const digestLocalTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Use a time on a 15-minute step (HH:mm)');

/** When the daily agenda and weekly summary go out (Phase 10 M5). */
export const digestSettingsSchema = z.strictObject({
  agendaEnabled: z.boolean(),
  agendaLocalTime: digestLocalTimeSchema,
  agendaSkipEmpty: z.boolean(),
  weeklyEnabled: z.boolean(),
  weeklyWeekday: isoWeekdaySchema,
  weeklyLocalTime: digestLocalTimeSchema,
});
export type DigestSettings = z.infer<typeof digestSettingsSchema>;

/** `PUT /notification-preferences`: every setting, replaced as a whole. */
export const notificationPreferencesSchema = digestSettingsSchema.extend({
  channels: notificationChannelsSchema,
  /** Phase 10 M8: open/click tracking per kind of email (all off by default). */
  emailTracking: emailTrackingSchema,
});
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

/** `GET /notification-preferences`; `timeZone` is the owner's zone the local times are in. */
export interface NotificationPreferencesView extends DigestSettings {
  channels: NotificationChannels;
  emailTracking: EmailTrackingSettings;
  /** EMAIL_TRACKING_ENABLED: false hides the tracking switches (they would do nothing). */
  trackingAvailable: boolean;
  timeZone: string;
}

/** The database column defaults: what an owner without a preferences row gets. */
export const DEFAULT_DIGEST_SETTINGS: DigestSettings = {
  agendaEnabled: true,
  agendaLocalTime: '07:30',
  agendaSkipEmpty: true,
  weeklyEnabled: true,
  weeklyWeekday: 1,
  weeklyLocalTime: '08:00',
};

/** A stored row's digest settings (extra columns ignored); null → the defaults. */
export function digestSettingsOf(row: DigestSettings | null): DigestSettings {
  if (row === null) return DEFAULT_DIGEST_SETTINGS;
  const { agendaEnabled, agendaLocalTime, agendaSkipEmpty } = row;
  const { weeklyEnabled, weeklyWeekday, weeklyLocalTime } = row;
  return {
    agendaEnabled,
    agendaLocalTime,
    agendaSkipEmpty,
    weeklyEnabled,
    weeklyWeekday,
    weeklyLocalTime,
  };
}
