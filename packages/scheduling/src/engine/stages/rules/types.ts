import type { Interval } from '../../../intervals';
import type { EpochMs, IanaZone, LocalDate, MinuteOfDay } from '../../../time';

/**
 * Owner-wide rules as the engine sees them (Phase 9 M5). Structurally identical to the shared
 * `GlobalRule` (validated by `globalRuleSchema` before it gets here); redeclared because this
 * package stays dependency-free.
 */
export type EngineGlobalRule =
  | { type: 'MAX_MEETINGS_PER_DAY'; config: { limit: number } }
  | { type: 'MAX_MEETINGS_PER_WEEK'; config: { limit: number } }
  | { type: 'MAX_MEETING_HOURS_PER_DAY'; config: { minutes: number } }
  | { type: 'MEETING_FREE_WEEKDAYS'; config: { weekdays: readonly number[] } }
  | {
      type: 'FOCUS_BLOCK';
      config: {
        weekdays: readonly number[];
        startMinute: MinuteOfDay;
        endMinute: MinuteOfDay;
        label?: string | undefined;
      };
    }
  | { type: 'MIN_GAP'; config: { minutes: number } };

export type EngineGlobalRuleType = EngineGlobalRule['type'];

/** Inclusive owner-local dates. */
export interface VacationRange {
  startDate: LocalDate;
  endDate: LocalDate;
}

export interface GlobalRulesContext {
  /** Active rules only. */
  rules: readonly EngineGlobalRule[];
  /** Day and week boundaries are the owner's. */
  ownerZone: IanaZone;
  weekStart: 1 | 7;
  /** The owner's active bookings over all event types, unpadded (decision D2). */
  existingBookings: readonly Interval[];
  vacations: readonly VacationRange[];
  /** `User.bookingsPausedAt` (decision D4): while set, nothing is offered. */
  pausedAt: EpochMs | null;
  /** Secret event types (and Phase 11 single-use links) may be booked inside focus blocks. */
  bypassFocusBlocks: boolean;
  /** The event's own buffers: MIN_GAP pads by the larger of the two, never the sum. */
  bufferBeforeMin: number;
  bufferAfterMin: number;
}

/** Why a candidate is refused: a rule type, or the vacation / pause states. */
export type RuleViolation = EngineGlobalRuleType | 'VACATION' | 'PAUSED';

/** `true` when the candidate may be offered under one rule. */
export type CandidateCheck = (candidate: Interval) => boolean;

export interface NamedCheck {
  reason: RuleViolation;
  allows: CandidateCheck;
}
