import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MINUTE_MS } from '../../time';
import { computeSlots } from '../compute-slots';
import { applySeats } from '../stages/apply-seats';
import type { EngineInput, GroupSession, Slot } from '../types';

import { at, span, starts, UTC } from './helpers';

const slot = (start: string, seatsLeft?: number): Slot => ({
  start: at(start),
  end: at(start) + 30 * MINUTE_MS,
  ...(seatsLeft === undefined ? {} : { seatsLeft }),
});

const session = (start: string, seatsLeft: number): GroupSession => ({
  ...span(start, new Date(at(start) + 30 * MINUTE_MS).toISOString()),
  seatsLeft,
});

describe('applySeats', () => {
  it('gives open slots the full seat limit', () => {
    const merged = applySeats([slot('2026-10-05T09:00:00Z')], [], 10);

    expect(merged).toEqual([slot('2026-10-05T09:00:00Z', 10)]);
  });

  it('merges offered sessions with their seats left, sorted by start', () => {
    const merged = applySeats(
      [slot('2026-10-05T09:00:00Z'), slot('2026-10-05T11:00:00Z')],
      [session('2026-10-05T10:00:00Z', 3)],
      10,
    );

    expect(merged.map((s) => [new Date(s.start).toISOString(), s.seatsLeft])).toEqual([
      ['2026-10-05T09:00:00.000Z', 10],
      ['2026-10-05T10:00:00.000Z', 3],
      ['2026-10-05T11:00:00.000Z', 10],
    ]);
  });

  it('drops full sessions', () => {
    expect(applySeats([], [session('2026-10-05T10:00:00Z', 0)], 10)).toEqual([]);
  });

  it('never returns a slot without a seat (property)', () => {
    const fcSession = fc
      .tuple(fc.integer({ min: 0, max: 200 }), fc.integer({ min: -5, max: 20 }))
      .map(([quarter, seatsLeft]) => ({
        start: quarter * 15 * MINUTE_MS,
        end: quarter * 15 * MINUTE_MS + 30 * MINUTE_MS,
        seatsLeft,
      }));
    const fcOpen = fc.integer({ min: 0, max: 200 }).map((quarter) => ({
      start: quarter * 15 * MINUTE_MS,
      end: quarter * 15 * MINUTE_MS + 30 * MINUTE_MS,
    }));

    fc.assert(
      fc.property(
        fc.array(fcOpen, { maxLength: 20 }),
        fc.array(fcSession, { maxLength: 20 }),
        fc.integer({ min: 2, max: 500 }),
        (open, sessions, limit) => {
          const merged = applySeats(open, sessions, limit);
          expect(merged.every((s) => (s.seatsLeft ?? 0) > 0)).toBe(true);
          expect(merged.map((s) => s.start)).toEqual(
            [...merged.map((s) => s.start)].sort((a, b) => a - b),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});

/** UTC host, Mon 2026-10-05 09:00–12:00, 30-minute slots every 30 minutes. */
const GROUP: EngineInput = {
  now: at('2026-10-04T00:00:00Z'),
  range: span('2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z'),
  hostZone: UTC,
  weeklyRules: [{ weekday: 1, startMinute: 540, endMinute: 720 }],
  overrides: [],
  busy: [],
  existingBookingStarts: [],
  settings: {
    durationMin: 30,
    slotStepMin: 30,
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    minNoticeMin: 0,
    window: { type: 'indefinite' },
    dailyLimit: null,
    weeklyLimit: null,
    weekStart: 1,
  },
  seats: { seatLimit: 5, sessions: [] },
};

const seatsOf = (slots: readonly Slot[]) =>
  slots.map((s) => [new Date(s.start).toISOString().slice(11, 16), s.seatsLeft]);

describe('computeSlots with seats (GROUP events)', () => {
  it('offers every free slot with the full seat limit', () => {
    expect(seatsOf(computeSlots(GROUP))).toEqual([
      ['09:00', 5],
      ['09:30', 5],
      ['10:00', 5],
      ['10:30', 5],
      ['11:00', 5],
      ['11:30', 5],
    ]);
  });

  it('does not let the host’s own session block its slot, and shows the seats left', () => {
    const slots = computeSlots({
      ...GROUP,
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    expect(seatsOf(slots)).toContainEqual(['10:00', 2]);
  });

  it('blocks slots overlapping a session, like any busy time', () => {
    const slots = computeSlots({
      ...GROUP,
      settings: { ...GROUP.settings, slotStepMin: 15 },
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    const times = seatsOf(slots).map(([time]) => time);
    expect(times).toContain('10:00');
    expect(times).not.toContain('09:45');
    expect(times).not.toContain('10:15');
  });

  it('applies the event’s buffers around a session', () => {
    const slots = computeSlots({
      ...GROUP,
      settings: { ...GROUP.settings, bufferAfterMin: 15, bufferBeforeMin: 15 },
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    const times = seatsOf(slots).map(([time]) => time);
    expect(times).toContain('10:00');
    expect(times).not.toContain('09:30');
    expect(times).not.toContain('10:30');
  });

  it('hides a full session', () => {
    const slots = computeSlots({
      ...GROUP,
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 0)] },
    });

    expect(starts(slots)).not.toContain('2026-10-05T10:00:00Z');
  });

  it('still subtracts other bookings and calendar blocks', () => {
    const slots = computeSlots({
      ...GROUP,
      busy: [span('2026-10-05T11:00:00Z', '2026-10-05T11:30:00Z')],
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    expect(starts(slots)).not.toContain('2026-10-05T11:00:00Z');
  });

  it('hides a session that busy time now overlaps (a calendar block added later)', () => {
    const slots = computeSlots({
      ...GROUP,
      busy: [span('2026-10-05T10:00:00Z', '2026-10-05T10:30:00Z')],
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    expect(starts(slots)).not.toContain('2026-10-05T10:00:00Z');
  });

  it('still offers a session on a day the daily limit is reached by that session', () => {
    const slots = computeSlots({
      ...GROUP,
      settings: { ...GROUP.settings, dailyLimit: 1 },
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    // Joining adds no booking; a new session would.
    expect(seatsOf(slots)).toEqual([['10:00', 2]]);
  });

  it('respects notice for joins too', () => {
    const slots = computeSlots({
      ...GROUP,
      now: at('2026-10-05T09:50:00Z'),
      settings: { ...GROUP.settings, minNoticeMin: 30 },
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    expect(starts(slots)).not.toContain('2026-10-05T10:00:00Z');
  });

  it('ignores a session of another length (the event offers one duration)', () => {
    const slots = computeSlots({
      ...GROUP,
      seats: {
        seatLimit: 5,
        sessions: [{ ...span('2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z'), seatsLeft: 2 }],
      },
    });

    // The hour-long session still blocks its time; it is not joinable at 30 minutes.
    expect(starts(slots)).not.toContain('2026-10-05T10:00:00Z');
    expect(starts(slots)).not.toContain('2026-10-05T10:30:00Z');
  });

  it('counts sessions toward owner-wide meeting limits', () => {
    const rules = {
      rules: [{ type: 'MAX_MEETINGS_PER_DAY' as const, config: { limit: 1 } }],
      ownerZone: UTC,
      weekStart: 1 as const,
      existingBookings: [],
      vacations: [],
      pausedAt: null,
      bypassFocusBlocks: false,
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
    };

    const slots = computeSlots({
      ...GROUP,
      globalRules: rules,
      seats: { seatLimit: 5, sessions: [session('2026-10-05T10:00:00Z', 2)] },
    });

    expect(seatsOf(slots)).toEqual([['10:00', 2]]);
  });

  it('leaves slots without seat counts when the event has no seats', () => {
    const { seats: _seats, ...oneOnOne } = GROUP;

    expect(computeSlots(oneOnOne).every((s) => s.seatsLeft === undefined)).toBe(true);
  });
});
