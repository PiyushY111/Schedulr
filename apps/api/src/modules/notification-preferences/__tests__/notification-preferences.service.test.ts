import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_DIGEST_SETTINGS,
  DEFAULT_EMAIL_TRACKING,
  DEFAULT_NOTIFICATION_CHANNELS,
} from '@scheduler/shared';
import type { NotificationPreferencesInput } from '@scheduler/shared';

import { NotFoundError } from '../../../lib/errors';
import type { NotificationPreferencesRepository } from '../notification-preferences.repository';
import { createNotificationPreferencesService } from '../notification-preferences.service';

const USER = '11111111-1111-4111-8111-111111111111';

const input: NotificationPreferencesInput = {
  channels: { ...DEFAULT_NOTIFICATION_CHANNELS, cancelled: { email: false, push: true } },
  agendaEnabled: true,
  agendaLocalTime: '06:45',
  agendaSkipEmpty: false,
  weeklyEnabled: false,
  weeklyWeekday: 5,
  weeklyLocalTime: '17:00',
  emailTracking: { TRANSACTIONAL: false, REMINDER: true, DIGEST: false },
};

interface SetupOptions {
  stored?: NotificationPreferencesInput | null;
  /** Null: no such user. */
  timeZone?: string | null;
  syncFails?: boolean;
  trackingAvailable?: boolean;
}

function setup({
  stored = null,
  timeZone = 'Europe/London',
  syncFails = false,
  trackingAvailable = true,
}: SetupOptions = {}) {
  const repository: NotificationPreferencesRepository = {
    find: vi.fn(() =>
      Promise.resolve(timeZone === null ? null : { timeZone, preferences: stored }),
    ),
    save: vi.fn(() => Promise.resolve()),
  };
  const syncDigests = vi.fn(() =>
    syncFails ? Promise.reject(new Error('Redis is down')) : Promise.resolve(),
  );
  const logger = { warn: vi.fn() };
  const service = createNotificationPreferencesService({
    repository,
    syncDigests,
    logger,
    trackingAvailable,
  });
  return { service, repository, syncDigests, logger };
}

describe('NotificationPreferencesService (Phase 10 M5)', () => {
  it('serves the defaults and the owner’s zone when nothing is saved yet', async () => {
    const { service } = setup();

    expect(await service.get(USER)).toEqual({
      channels: DEFAULT_NOTIFICATION_CHANNELS,
      ...DEFAULT_DIGEST_SETTINGS,
      emailTracking: DEFAULT_EMAIL_TRACKING,
      trackingAvailable: true,
      timeZone: 'Europe/London',
    });
  });

  it('reads tracking through the tolerant parser and says when the feature is off', async () => {
    // A row saved before M8 has the column default `{}`; junk reads as all off.
    const { service } = setup({
      stored: { ...input, emailTracking: { REMINDER: { tracking: true } } as never },
      trackingAvailable: false,
    });

    expect(await service.get(USER)).toMatchObject({
      emailTracking: { TRANSACTIONAL: false, REMINDER: true, DIGEST: false },
      trackingAvailable: false,
    });
  });

  it('serves saved preferences; channels read through the tolerant parser', async () => {
    const { service } = setup({
      stored: {
        ...input,
        channels: { created: { email: false } } as never,
        emailTracking: { REMINDER: { tracking: true } } as never,
      },
    });

    expect(await service.get(USER)).toEqual({
      ...input,
      channels: { ...DEFAULT_NOTIFICATION_CHANNELS, created: { email: false, push: true } },
      trackingAvailable: true,
      timeZone: 'Europe/London',
    });
  });

  it('saves, then re-syncs the digest schedulers in the owner’s zone', async () => {
    const { service, repository, syncDigests } = setup();

    const view = await service.update(USER, input);

    expect(repository.save).toHaveBeenCalledWith(USER, input);
    expect(syncDigests).toHaveBeenCalledWith(USER, {
      timeZone: 'Europe/London',
      agendaEnabled: true,
      agendaLocalTime: '06:45',
      weeklyEnabled: false,
      weeklyWeekday: 5,
      weeklyLocalTime: '17:00',
    });
    expect(view).toEqual({ ...input, trackingAvailable: true, timeZone: 'Europe/London' });
  });

  it('keeps the save when the scheduler sync fails (the nightly reconcile catches up)', async () => {
    const { service, logger } = setup({ syncFails: true });

    await expect(service.update(USER, input)).resolves.toMatchObject({ agendaLocalTime: '06:45' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('re-syncs after the owner’s zone changes, with their saved settings', async () => {
    const { service, syncDigests } = setup({ stored: input, timeZone: 'America/New_York' });

    await service.resyncDigests(USER);

    expect(syncDigests).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ timeZone: 'America/New_York', agendaLocalTime: '06:45' }),
    );
  });

  it('refuses an unknown owner', async () => {
    const { service } = setup({ timeZone: null });

    await expect(service.get(USER)).rejects.toBeInstanceOf(NotFoundError);
  });
});
