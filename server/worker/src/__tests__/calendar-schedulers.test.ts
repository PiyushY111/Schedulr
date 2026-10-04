import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import {
  CALENDAR_RECONCILE_SCHEDULER_ID,
  CALENDAR_REFRESH_SCHEDULER_ID,
  CALENDAR_RENEW_SCHEDULER_ID,
  CALENDAR_SAFETY_POLL_SCHEDULER_ID,
  registerCalendarSchedulers,
} from '../schedulers/register';

/** Phase 9 M3 schedules, against a recording queue (the Redis-backed check is schedulers.test). */
describe('registerCalendarSchedulers (stable ids, plan schedule)', () => {
  it('upserts the four calendar-sync schedules', async () => {
    const queue = { upsertJobScheduler: vi.fn(() => Promise.resolve(undefined as never)) };

    await registerCalendarSchedulers(queue, 10, pino({ level: 'silent' }));

    expect(queue.upsertJobScheduler.mock.calls).toEqual([
      [CALENDAR_REFRESH_SCHEDULER_ID, { every: 600_000 }, { name: 'refresh-all', data: {} }],
      [CALENDAR_RENEW_SCHEDULER_ID, { every: 3_600_000 }, { name: 'renew-channels', data: {} }],
      [CALENDAR_SAFETY_POLL_SCHEDULER_ID, { every: 3_600_000 }, { name: 'safety-poll', data: {} }],
      [
        CALENDAR_RECONCILE_SCHEDULER_ID,
        { pattern: '30 3 * * *', tz: 'UTC' },
        { name: 'reconcile', data: {} },
      ],
    ]);
  });
});
