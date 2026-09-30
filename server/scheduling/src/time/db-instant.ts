import type { EpochMs } from './types';

/**
 * Database boundary only: Prisma reads and writes `timestamptz` as JS Dates. Everything else
 * works in epoch milliseconds; convert right at the repository call.
 */
export const toDbInstant = (instant: EpochMs): Date => new Date(instant);

export const fromDbInstant = (value: Date): EpochMs => value.getTime();
