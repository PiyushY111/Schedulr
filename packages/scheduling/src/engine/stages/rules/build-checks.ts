import { focusBlockCheck } from './focus-blocks';
import { maxHoursPerDayCheck } from './max-hours-per-day';
import { maxPerDayCheck } from './max-per-day';
import { maxPerWeekCheck } from './max-per-week';
import { meetingFreeWeekdaysCheck } from './meeting-free-weekdays';
import { minGapCheck } from './min-gap';
import { ownerCalendar } from './owner-calendar';
import type { OwnerCalendar } from './owner-calendar';
import type { EngineGlobalRule, GlobalRulesContext, NamedCheck } from './types';
import { pauseCheck, vacationCheck } from './vacations-and-pause';

/** Cheapest first; the first failing check names the refusal (booking-time 409 details). */
const RULE_ORDER: readonly EngineGlobalRule['type'][] = [
  'MEETING_FREE_WEEKDAYS',
  'FOCUS_BLOCK',
  'MIN_GAP',
  'MAX_MEETING_HOURS_PER_DAY',
  'MAX_MEETINGS_PER_DAY',
  'MAX_MEETINGS_PER_WEEK',
];

function checkFor(
  rule: EngineGlobalRule,
  context: GlobalRulesContext,
  calendar: OwnerCalendar,
): NamedCheck | null {
  const bookings = context.existingBookings;
  switch (rule.type) {
    case 'MEETING_FREE_WEEKDAYS':
      return {
        reason: rule.type,
        allows: meetingFreeWeekdaysCheck(rule.config.weekdays, calendar),
      };
    case 'FOCUS_BLOCK':
      if (context.bypassFocusBlocks) return null;
      return {
        reason: rule.type,
        allows: focusBlockCheck(rule.config, context.ownerZone, calendar),
      };
    case 'MIN_GAP':
      return {
        reason: rule.type,
        allows: minGapCheck(bookings, {
          minGapMin: rule.config.minutes,
          bufferBeforeMin: context.bufferBeforeMin,
          bufferAfterMin: context.bufferAfterMin,
        }),
      };
    case 'MAX_MEETING_HOURS_PER_DAY':
      return {
        reason: rule.type,
        allows: maxHoursPerDayCheck(rule.config.minutes, bookings, calendar),
      };
    case 'MAX_MEETINGS_PER_DAY':
      return { reason: rule.type, allows: maxPerDayCheck(rule.config.limit, bookings, calendar) };
    case 'MAX_MEETINGS_PER_WEEK':
      return { reason: rule.type, allows: maxPerWeekCheck(rule.config.limit, bookings, calendar) };
  }
}

/** Every active check for `context`, pause and vacations first, then the rules by cost. */
export function buildRuleChecks(context: GlobalRulesContext): NamedCheck[] {
  const calendar = ownerCalendar(context.ownerZone, context.weekStart);
  const rank = (rule: EngineGlobalRule) => RULE_ORDER.indexOf(rule.type);
  const rules = [...context.rules]
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((rule) => checkFor(rule, context, calendar) ?? []);
  return [
    { reason: 'PAUSED', allows: pauseCheck(context.pausedAt) },
    { reason: 'VACATION', allows: vacationCheck(context.vacations, calendar) },
    ...rules,
  ];
}
