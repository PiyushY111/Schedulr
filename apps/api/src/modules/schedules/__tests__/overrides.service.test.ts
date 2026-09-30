import { describe, expect, it } from 'vitest';

import { ValidationError } from '../../../lib/errors';
import type { OverrideRepository } from '../overrides.repository';
import { createOverrideService } from '../overrides.service';

function serviceAt(now: string, timeZone: string) {
  const repository: OverrideRepository = {
    scheduleTimeZone: () => Promise.resolve(timeZone),
    list: () => Promise.resolve([]),
    upsertMany: (_owner, _schedule, dates) =>
      Promise.resolve(
        dates.map((date) => ({
          id: date,
          date,
          unavailable: true,
          ranges: [],
          source: 'MANUAL' as const,
        })),
      ),
    deleteOne: () => Promise.resolve(true),
    deleteByDates: () => Promise.resolve(0),
  };
  return createOverrideService({ overrides: repository, now: () => new Date(now) });
}

describe('past dates are judged in the schedule zone', () => {
  // 12:00 UTC on the 29th is already the 30th in Kiritimati (UTC+14).
  const NOW = '2026-09-29T12:00:00Z';
  const body = { dates: ['2026-09-29'], unavailable: true, ranges: [] };

  it('rejects a date that is today in UTC but yesterday in the schedule zone', async () => {
    await expect(
      serviceAt(NOW, 'Pacific/Kiritimati').bulk('owner', 'schedule', body),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('accepts the same date for a UTC schedule', async () => {
    await expect(serviceAt(NOW, 'UTC').bulk('owner', 'schedule', body)).resolves.toHaveLength(1);
  });
});
