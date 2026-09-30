import type {
  BookingWindow,
  EngineInput,
  EpochMs,
  Interval,
  LocalDate,
  Weekday,
} from '@scheduler/scheduling';
import { parseZone } from '@scheduler/scheduling';
import { fromSettingsRow } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';

import type { SlotEventType, SlotOverride, SlotSchedule } from './repository';

function windowOf(window: EventSettings['window']): BookingWindow {
  switch (window.type) {
    case 'ROLLING':
      return { type: 'rolling', days: window.days, businessDaysOnly: window.businessDays };
    case 'RANGE':
      return { type: 'range', start: window.start as LocalDate, end: window.end as LocalDate };
    case 'INDEFINITE':
      return { type: 'indefinite' };
  }
}

export interface EngineInputSource {
  now: EpochMs;
  range: Interval;
  eventType: SlotEventType;
  schedule: SlotSchedule;
  overrides: readonly SlotOverride[];
  busy: readonly Interval[];
  /** Starts of this event type's active bookings, for the daily/weekly limits (Phase 6). */
  existingBookingStarts?: readonly EpochMs[];
  duration: number;
}

/** Stored rows → the engine's input. Stored minutes and dates are already validated on write. */
export function toEngineInput(source: EngineInputSource): EngineInput {
  const { eventType, schedule, duration } = source;
  const settings = fromSettingsRow(eventType.settings);
  return {
    now: source.now,
    range: source.range,
    hostZone: parseZone(schedule.timeZone),
    weeklyRules: schedule.rules.map((rule) => ({ ...rule, weekday: rule.weekday as Weekday })),
    overrides: source.overrides.map((override) => ({
      ...override,
      date: override.date as LocalDate,
    })),
    busy: source.busy,
    existingBookingStarts: source.existingBookingStarts ?? [],
    settings: {
      durationMin: duration,
      slotStepMin: settings.slotStepMin ?? duration,
      bufferBeforeMin: settings.bufferBeforeMin,
      bufferAfterMin: settings.bufferAfterMin,
      minNoticeMin: settings.minNoticeMin,
      window: windowOf(settings.window),
      dailyLimit: settings.dailyLimit,
      weeklyLimit: settings.weeklyLimit,
      weekStart: eventType.weekStart === 'SUNDAY' ? 7 : 1,
    },
  };
}
