import { addDays } from '@scheduler/shared';
import type { PublicVacation } from '@scheduler/shared';

/** The first owner-local date open again after a vacation (its last day is inclusive). */
export const firstDateAfter = (vacation: PublicVacation): string => addDays(vacation.until, 1);
