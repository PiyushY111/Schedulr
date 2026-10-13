import type { DigestScheduleInput } from '@scheduler/jobs';
import {
  DEFAULT_EMAIL_TRACKING,
  DEFAULT_NOTIFICATION_CHANNELS,
  digestSettingsOf,
  parseStoredChannels,
  parseStoredTracking,
} from '@scheduler/shared';
import type { NotificationPreferencesInput, NotificationPreferencesView } from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

import type {
  NotificationPreferencesRepository,
  StoredPreferences,
} from './notification-preferences.repository';

export interface NotificationPreferencesDeps {
  repository: NotificationPreferencesRepository;
  /** `syncDigestSchedulers` on the maintenance queue. */
  syncDigests: (userId: string, input: DigestScheduleInput) => Promise<void>;
  logger: Pick<Logger, 'warn'>;
  /** Phase 10 M8: EMAIL_TRACKING_ENABLED (the settings page hides the switches when off). */
  trackingAvailable: boolean;
}

function viewOf(
  { timeZone, preferences }: StoredPreferences,
  trackingAvailable: boolean,
): NotificationPreferencesView {
  return {
    channels:
      preferences === null
        ? DEFAULT_NOTIFICATION_CHANNELS
        : parseStoredChannels(preferences.channels),
    ...digestSettingsOf(preferences),
    // JSON column (`{ CATEGORY: { tracking } }`); anything unexpected reads as off.
    emailTracking:
      preferences === null
        ? DEFAULT_EMAIL_TRACKING
        : parseStoredTracking(preferences.emailTracking),
    trackingAvailable,
    timeZone,
  };
}

/**
 * Phase 10 M5: which booking changes reach the owner by email and push, and when the daily
 * agenda and weekly summary go out. Saving re-syncs the digest schedulers; a failed sync keeps
 * the save (the worker's nightly reconcile rebuilds the schedulers from the database).
 */
export function createNotificationPreferencesService(deps: NotificationPreferencesDeps) {
  const { repository, logger, trackingAvailable } = deps;

  const load = async (userId: string) => {
    const stored = await repository.find(userId);
    if (stored === null) throw new NotFoundError('User not found');
    return stored;
  };

  const sync = async (userId: string, view: NotificationPreferencesView) => {
    const { timeZone, agendaEnabled, agendaLocalTime, weeklyEnabled } = view;
    const { weeklyWeekday, weeklyLocalTime } = view;
    try {
      await deps.syncDigests(userId, {
        timeZone,
        agendaEnabled,
        agendaLocalTime,
        weeklyEnabled,
        weeklyWeekday,
        weeklyLocalTime,
      });
    } catch (error) {
      logger.warn(
        { err: error, userId, event: 'digests.sync_failed' },
        'Could not sync digest schedulers; the nightly reconcile will',
      );
    }
  };

  return {
    async get(userId: string): Promise<NotificationPreferencesView> {
      return viewOf(await load(userId), trackingAvailable);
    },

    async update(
      userId: string,
      input: NotificationPreferencesInput,
    ): Promise<NotificationPreferencesView> {
      const { timeZone } = await load(userId);
      await repository.save(userId, input);
      const view: NotificationPreferencesView = { ...input, trackingAvailable, timeZone };
      await sync(userId, view);
      return view;
    },

    /** After the owner's zone changed: the same local times, in the new zone. */
    async resyncDigests(userId: string): Promise<void> {
      await sync(userId, viewOf(await load(userId), trackingAvailable));
    },
  };
}

export type NotificationPreferencesService = ReturnType<
  typeof createNotificationPreferencesService
>;
