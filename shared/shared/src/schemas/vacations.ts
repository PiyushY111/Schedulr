import { z } from 'zod';

import { daysBetween } from '../calendar-date';

import { isoDate } from './common';

export const VACATION_MESSAGE_MAX = 280;
/** Longest single period; longer breaks are several periods (or the pause switch). */
export const VACATION_MAX_DAYS = 366;

/** Optional note shown on the booking page; blank means none. */
const message = z
  .string()
  .trim()
  .max(VACATION_MESSAGE_MAX, `Use at most ${String(VACATION_MESSAGE_MAX)} characters`)
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

const rangeIssues = (
  { startDate, endDate }: { startDate: string; endDate: string },
  ctx: z.RefinementCtx,
) => {
  const span = daysBetween(startDate, endDate);
  if (span < 0) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End on or after the start date' });
  } else if (span >= VACATION_MAX_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: `A vacation can last at most ${String(VACATION_MAX_DAYS)} days`,
    });
  }
};

/** Owner-local calendar dates, both inclusive. */
export const vacationCreateSchema = z
  .strictObject({ startDate: isoDate, endDate: isoDate, message })
  .superRefine(rangeIssues);

export type VacationCreate = z.infer<typeof vacationCreateSchema>;

export interface VacationView {
  id: string;
  startDate: string;
  endDate: string;
  message: string | null;
}

/** Bookings already inside a new period: kept, but listed so the UI can warn. */
export interface VacationBookingInRange {
  uid: string;
  startUtc: string;
  title: string;
}

export interface VacationCreated {
  vacation: VacationView;
  bookingsInRange: VacationBookingInRange[];
}

/** On the public profile while today (owner-local) is inside a vacation. */
export interface PublicVacation {
  /** Last day off (inclusive). */
  until: string;
  message: string | null;
}
