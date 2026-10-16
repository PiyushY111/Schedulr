import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck } from './types';

/** No meeting may start on a listed owner-local weekday. */
export function meetingFreeWeekdaysCheck(
  weekdays: readonly number[],
  calendar: OwnerCalendar,
): CandidateCheck {
  const free = new Set(weekdays);
  return (candidate) => !free.has(calendar.weekdayOf(candidate.start));
}
