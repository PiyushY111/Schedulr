import { describe, expect, it } from 'vitest';

import { planReminders } from '../plan-reminders';
import type { ReminderBooking } from '../plan-reminders';
import { parseReminderJobId, reminderJobId } from '../reminder-job-id';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 9, 4, 10);
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

const booking = (overrides: Partial<ReminderBooking> = {}): ReminderBooking => ({
  bookingId: ID,
  startUtc: NOW + 48 * HOUR,
  status: 'CONFIRMED',
  settings: { offsetsMin: [1440, 60], invitee: true, owner: true },
  ...overrides,
});
const summary = (plans: ReturnType<typeof planReminders>) =>
  plans.map((p) => `${p.audience}:${String(p.offsetMin)}`);

describe('planReminders', () => {
  it('defaults: 2 audiences × 2 offsets, longest first, at start − offset', () => {
    const plans = planReminders(booking(), NOW);

    expect(summary(plans)).toEqual(['invitee:1440', 'invitee:60', 'owner:1440', 'owner:60']);
    expect(plans[1]?.runAt).toBe(NOW + 47 * HOUR);
  });

  it('booked 30 minutes before the start → none', () => {
    expect(planReminders(booking({ startUtc: NOW + 30 * MINUTE }), NOW)).toEqual([]);
  });

  it('booked 2 hours before → only the 1 h reminders', () => {
    expect(summary(planReminders(booking({ startUtc: NOW + 2 * HOUR }), NOW))).toEqual([
      'invitee:60',
      'owner:60',
    ]);
  });

  it('skips a reminder less than a minute away', () => {
    expect(planReminders(booking({ startUtc: NOW + 60 * MINUTE + 30_000 }), NOW)).toEqual([]);
  });

  it('owner toggle off → invitee only', () => {
    const plans = planReminders(
      booking({ settings: { offsetsMin: [60], invitee: true, owner: false } }),
      NOW,
    );

    expect(summary(plans)).toEqual(['invitee:60']);
  });

  it.each(['CANCELLED', 'RESCHEDULED', 'PENDING'] as const)('%s → none', (status) => {
    expect(planReminders(booking({ status }), NOW)).toEqual([]);
  });

  it('dedupes offsets', () => {
    expect(
      summary(
        planReminders(
          booking({ settings: { offsetsMin: [60, 60, 15], invitee: true, owner: false } }),
          NOW,
        ),
      ),
    ).toEqual(['invitee:60', 'invitee:15']);
  });
});

describe('reminder job id', () => {
  const key = { bookingId: ID, audience: 'owner' as const, offsetMin: 60, startUtc: NOW };

  it('is stable, has no colon, and round-trips', () => {
    const id = reminderJobId(key);

    expect(id).toBe(`rem_${ID}_owner_60_${String(NOW)}`);
    expect(id).not.toContain(':');
    expect(parseReminderJobId(id)).toEqual(key);
  });

  it('differs after a reschedule (the start is part of it)', () => {
    expect(reminderJobId({ ...key, startUtc: NOW + HOUR })).not.toBe(reminderJobId(key));
  });

  it('refuses anything else', () => {
    expect(parseReminderJobId('deliver_x')).toBeNull();
  });
});
