import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WARMUP_SCHEDULE,
  parseStoredWarmupSchedule,
  warmupScheduleSchema,
} from '../warmup';

describe('warm-up schedule (Phase 10 M10)', () => {
  it('defaults to the planned ramp, unlimited from day 28', () => {
    expect(DEFAULT_WARMUP_SCHEDULE).toEqual({
      steps: [
        { day: 1, cap: 50 },
        { day: 2, cap: 100 },
        { day: 3, cap: 200 },
        { day: 5, cap: 400 },
        { day: 7, cap: 800 },
        { day: 10, cap: 1500 },
        { day: 14, cap: 3000 },
        { day: 21, cap: 6000 },
      ],
      unlimitedFromDay: 28,
    });
    expect(warmupScheduleSchema.safeParse(DEFAULT_WARMUP_SCHEDULE).success).toBe(true);
  });

  it('refuses a schedule that is not monotonic, or ends before its last step', () => {
    const bad = [
      {
        steps: [
          { day: 1, cap: 100 },
          { day: 2, cap: 50 },
        ],
        unlimitedFromDay: 10,
      },
      {
        steps: [
          { day: 2, cap: 50 },
          { day: 2, cap: 100 },
        ],
        unlimitedFromDay: 10,
      },
      {
        steps: [
          { day: 1, cap: 50 },
          { day: 5, cap: 100 },
        ],
        unlimitedFromDay: 5,
      },
      { steps: [{ day: 3, cap: 50 }], unlimitedFromDay: 10 },
      { steps: [], unlimitedFromDay: 10 },
    ];
    for (const schedule of bad) {
      expect(warmupScheduleSchema.safeParse(schedule).success).toBe(false);
    }
  });

  it('reads a stored column tolerantly: anything invalid is the default', () => {
    const custom = { steps: [{ day: 1, cap: 10 }], unlimitedFromDay: 3 };

    expect(parseStoredWarmupSchedule(custom)).toEqual(custom);
    expect(parseStoredWarmupSchedule(null)).toEqual(DEFAULT_WARMUP_SCHEDULE);
    expect(parseStoredWarmupSchedule({ steps: 'x' })).toEqual(DEFAULT_WARMUP_SCHEDULE);
  });
});
