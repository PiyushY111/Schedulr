import type { GlobalRule, GlobalRuleType, GlobalRuleView } from '../schemas/index.ts';

/** Every rule type except focus blocks: one per owner. */
export type SingletonRuleType = Exclude<GlobalRuleType, 'FOCUS_BLOCK'>;

/** What a new rule of each type starts with (a sensible, valid config). */
export const DEFAULT_RULES: { [T in GlobalRuleType]: Extract<GlobalRule, { type: T }> } = {
  MAX_MEETINGS_PER_DAY: { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 4 } },
  MAX_MEETINGS_PER_WEEK: { type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 15 } },
  MAX_MEETING_HOURS_PER_DAY: { type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 240 } },
  MIN_GAP: { type: 'MIN_GAP', config: { minutes: 15 } },
  MEETING_FREE_WEEKDAYS: { type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [5] } },
  FOCUS_BLOCK: {
    type: 'FOCUS_BLOCK',
    config: { weekdays: [1, 2, 3, 4, 5], startMinute: 9 * 60, endMinute: 11 * 60, label: '' },
  },
};

export const RULE_TEXT: Record<GlobalRuleType, { title: string; description: string }> = {
  MAX_MEETINGS_PER_DAY: {
    title: 'Meetings per day',
    description: 'Stop offering times once a day has this many bookings.',
  },
  MAX_MEETINGS_PER_WEEK: {
    title: 'Meetings per week',
    description: 'Stop offering times once a week has this many bookings.',
  },
  MAX_MEETING_HOURS_PER_DAY: {
    title: 'Meeting hours per day',
    description: 'Keep the total time in meetings on any day under this.',
  },
  MIN_GAP: {
    title: 'Gap between meetings',
    description: 'Leave at least this much time between any two meetings.',
  },
  MEETING_FREE_WEEKDAYS: {
    title: 'Meeting-free days',
    description: 'No one can book you on these days.',
  },
  FOCUS_BLOCK: {
    title: 'Focus block',
    description: 'Protected time on chosen days; secret event types can still be booked.',
  },
};

/** Section order on the page. */
export const LIMIT_TYPES = [
  'MAX_MEETINGS_PER_DAY',
  'MAX_MEETINGS_PER_WEEK',
  'MAX_MEETING_HOURS_PER_DAY',
  'MIN_GAP',
] as const satisfies readonly SingletonRuleType[];

export const singletonOf = (
  rules: readonly GlobalRuleView[],
  type: SingletonRuleType,
): GlobalRuleView | undefined => rules.find((rule) => rule.type === type);

/** "2 h 30 min", "45 min", "4 h". */
export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}
