import { describe, expect, it } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '../channels';
import {
  DEFAULT_DIGEST_SETTINGS,
  digestSettingsOf,
  notificationPreferencesSchema,
} from '../preferences';

const valid = {
  channels: DEFAULT_NOTIFICATION_CHANNELS,
  emailTracking: { TRANSACTIONAL: false, REMINDER: true, DIGEST: false },
  agendaEnabled: true,
  agendaLocalTime: '07:30',
  agendaSkipEmpty: true,
  weeklyEnabled: false,
  weeklyWeekday: 7,
  weeklyLocalTime: '18:45',
};

describe('notification preferences', () => {
  it('accepts a full preferences body', () => {
    expect(notificationPreferencesSchema.safeParse(valid).success).toBe(true);
  });

  it('only takes local times on a 15-minute step', () => {
    const at = (time: string) =>
      notificationPreferencesSchema.safeParse({ ...valid, agendaLocalTime: time }).success;

    expect([at('00:00'), at('23:45'), at('09:15')]).toEqual([true, true, true]);
    expect([at('07:10'), at('24:00'), at('7:30'), at('07:30:00')]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('takes ISO weekdays 1 (Monday) to 7 (Sunday)', () => {
    const on = (weekday: number) =>
      notificationPreferencesSchema.safeParse({ ...valid, weeklyWeekday: weekday }).success;

    expect([on(1), on(7), on(0), on(8), on(1.5)]).toEqual([true, true, false, false, false]);
  });

  it('rejects unknown fields', () => {
    expect(notificationPreferencesSchema.safeParse({ ...valid, quietHours: true }).success).toBe(
      false,
    );
  });

  it('reads the digest settings of a stored row, or the defaults without one', () => {
    expect(digestSettingsOf(null)).toEqual(DEFAULT_DIGEST_SETTINGS);
    expect(DEFAULT_DIGEST_SETTINGS).toEqual({
      agendaEnabled: true,
      agendaLocalTime: '07:30',
      agendaSkipEmpty: true,
      weeklyEnabled: true,
      weeklyWeekday: 1,
      weeklyLocalTime: '08:00',
    });
    // A stored row carries other columns too (channels, tracking): they are left out.
    const row = { ...valid, channels: {} };
    expect(digestSettingsOf(row)).toEqual({
      agendaEnabled: true,
      agendaLocalTime: '07:30',
      agendaSkipEmpty: true,
      weeklyEnabled: false,
      weeklyWeekday: 7,
      weeklyLocalTime: '18:45',
    });
  });
});
