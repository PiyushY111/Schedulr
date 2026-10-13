import type { NotificationPreferencesInput } from '@scheduler/shared';

import type { Database } from '../../lib/db';

export interface StoredPreferences {
  timeZone: string;
  /** Null until the owner first saves (the column defaults apply). */
  preferences: NotificationPreferencesInput | null;
}

export interface NotificationPreferencesRepository {
  /** Null for an unknown user. */
  find: (userId: string) => Promise<StoredPreferences | null>;
  save: (userId: string, input: NotificationPreferencesInput) => Promise<void>;
}

/** Phase 10 M5: the owner's notification preferences (the only Prisma caller of this module). */
export function createNotificationPreferencesRepository(
  prisma: Database,
): NotificationPreferencesRepository {
  return {
    async find(userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          timeZone: true,
          notificationPreference: {
            select: {
              channels: true,
              agendaEnabled: true,
              agendaLocalTime: true,
              agendaSkipEmpty: true,
              weeklyEnabled: true,
              weeklyWeekday: true,
              weeklyLocalTime: true,
            },
          },
        },
      });
      if (user === null) return null;
      const row = user.notificationPreference;
      return {
        timeZone: user.timeZone,
        // `channels` is JSON: the service reads it through the tolerant parser.
        preferences: row === null ? null : ({ ...row } as NotificationPreferencesInput),
      };
    },

    async save(userId, input) {
      await prisma.notificationPreference.upsert({
        where: { userId },
        create: { userId, ...input },
        update: input,
      });
    },
  };
}
