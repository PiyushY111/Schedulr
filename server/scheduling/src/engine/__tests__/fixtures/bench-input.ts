import { addDays, fromIsoUtc, localDateOf, MINUTE_MS, parseZone } from '../../../time';
import type { EngineInput } from '../../types';

import { settings, weekdays } from './settings';

const ZONE = parseZone('America/New_York');
const START = fromIsoUtc('2026-10-01T04:00:00Z');
const DAYS = 60;
const HOUR = 60 * MINUTE_MS;

/** Deterministic spread so every run measures the same work. */
const spread = (count: number, everyHours: number, offsetMin: number) =>
  Array.from({ length: count }, (_, i) => START + i * everyHours * HOUR + offsetMin * MINUTE_MS);

/**
 * The M3 benchmark scenario: New York host, Mon–Fri 09–17, 60 days, 30-minute meetings every
 * 15 minutes, 10/10 buffers, 200 busy blocks, 20 overrides and 30 existing bookings.
 */
export const BENCH_INPUT: EngineInput = {
  now: START,
  range: { start: START, end: START + DAYS * 24 * HOUR },
  hostZone: ZONE,
  weeklyRules: weekdays(540, 1020),
  overrides: Array.from({ length: 20 }, (_, i) => ({
    date: addDays(localDateOf(START, ZONE), i * 3),
    unavailable: i % 2 === 0,
    ranges: i % 2 === 0 ? [] : [{ startMinute: 600, endMinute: 900 }],
  })),
  busy: spread(200, 7, 13).map((start) => ({ start, end: start + 45 * MINUTE_MS })),
  existingBookingStarts: spread(30, 47, 30),
  settings: settings({
    durationMin: 30,
    slotStepMin: 15,
    bufferBeforeMin: 10,
    bufferAfterMin: 10,
    dailyLimit: 6,
    weeklyLimit: 20,
  }),
};

/** The same scenario with every Phase 9 global rule active (budget unchanged). */
export const BENCH_INPUT_WITH_RULES: EngineInput = {
  ...BENCH_INPUT,
  globalRules: {
    rules: [
      { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 5 } },
      { type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 18 } },
      { type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 300 } },
      { type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [3] } },
      { type: 'FOCUS_BLOCK', config: { weekdays: [1, 2, 4, 5], startMinute: 540, endMinute: 600 } },
      { type: 'MIN_GAP', config: { minutes: 15 } },
    ],
    ownerZone: ZONE,
    weekStart: 1,
    existingBookings: spread(30, 47, 30).map((start) => ({ start, end: start + 30 * MINUTE_MS })),
    vacations: [
      {
        startDate: addDays(localDateOf(START, ZONE), 40),
        endDate: addDays(localDateOf(START, ZONE), 44),
      },
    ],
    pausedAt: null,
    bypassFocusBlocks: false,
    bufferBeforeMin: 10,
    bufferAfterMin: 10,
  },
};
