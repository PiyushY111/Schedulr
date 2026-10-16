import type { OwnerCalendar } from './owner-calendar';
import type { CandidateCheck, VacationRange } from './types';

/** While bookings are paused (decision D4) nothing is offered. */
export const pauseCheck =
  (pausedAt: number | null): CandidateCheck =>
  () =>
    pausedAt === null;

/** A candidate touching any owner-local vacation date (both ends inclusive) is refused. */
export function vacationCheck(
  vacations: readonly VacationRange[],
  calendar: OwnerCalendar,
): CandidateCheck {
  if (vacations.length === 0) return () => true;
  const onVacation = (date: string) =>
    vacations.some((vacation) => vacation.startDate <= date && date <= vacation.endDate);
  return (candidate) => !calendar.datesOf(candidate).some(onVacation);
}
