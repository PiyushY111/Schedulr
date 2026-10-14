import type { Interval } from '../intervals';
import type { EpochMs, IanaZone, LocalDate, MinuteOfDay, Weekday } from '../time';

import type { GlobalRulesContext } from './stages/rules/types';

export interface WeeklyRule {
  weekday: Weekday;
  startMinute: MinuteOfDay;
  endMinute: MinuteOfDay;
}

export interface DateOverrideInput {
  date: LocalDate;
  unavailable: boolean;
  /** Ignored when `unavailable`. */
  ranges: readonly { startMinute: MinuteOfDay; endMinute: MinuteOfDay }[];
}

export type BookingWindow =
  | { type: 'rolling'; days: number; businessDaysOnly: boolean }
  /** Inclusive dates in the host zone. */
  | { type: 'range'; start: LocalDate; end: LocalDate }
  | { type: 'indefinite' };

export interface EngineSettings {
  durationMin: number;
  /** The caller defaults this to `durationMin` when the event type has no step. */
  slotStepMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeMin: number;
  window: BookingWindow;
  dailyLimit: number | null;
  weeklyLimit: number | null;
  /** ISO weekday the host's week starts on: Monday (1) or Sunday (7). */
  weekStart: 1 | 7;
}

export interface EngineInput {
  /** The engine never reads the clock. */
  now: EpochMs;
  /** Requested window in UTC (the invitee's from/to). */
  range: Interval;
  /** The schedule's zone: rules and overrides are wall-clock times there. */
  hostZone: IanaZone;
  weeklyRules: readonly WeeklyRule[];
  overrides: readonly DateOverrideInput[];
  /** Phase 5: Google busy blocks; Phase 6: bookings, already padded by their own buffers. */
  busy: readonly Interval[];
  /** Starts of existing bookings, for the daily/weekly limits (Phase 6 fills this). */
  existingBookingStarts: readonly EpochMs[];
  settings: EngineSettings;
  /** Phase 9: owner-wide rules, vacations and pause, applied last. Absent: none. */
  globalRules?: GlobalRulesContext | undefined;
  /**
   * Phase 11 M3: exact working intervals (a one-off meeting's hand-picked windows) used instead
   * of the weekly rules and date overrides. Every later stage still applies. Absent: the schedule.
   */
  workingIntervalsOverride?: readonly Interval[] | undefined;
}

export interface Slot {
  start: EpochMs;
  end: EpochMs;
}

/** Slots of one date in the **invitee's** zone. */
export interface SlotDay {
  date: LocalDate;
  slots: Slot[];
}
