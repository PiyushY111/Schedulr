import { addDays, parseLocalDate, parseZone, startOfLocalDay, toIsoUtc } from '@scheduler/scheduling';
import { todayIn } from '@scheduler/shared';
import type { PublicVacation, VacationCreate, VacationCreated, VacationView } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { ConflictError, fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import type { VacationRepository } from './vacation.repository';

export interface VacationServiceDeps {
  vacations: VacationRepository;
  clock: Clock;
  /** Runs after every write: a vacation closes every slot in its range. */
  onAvailabilityChange?: AvailabilityInvalidator;
}

/**
 * Vacation periods (Phase 9 M6): owner-local dates, both inclusive, never overlapping. Bookings
 * already inside a new period are kept (the owner decides), and returned so the UI can warn.
 */
export function createVacationService({
  vacations,
  clock,
  onAvailabilityChange = noInvalidation,
}: VacationServiceDeps) {
  const zoneOf = async (ownerId: string) =>
    parseZone((await vacations.ownerTimeZone(ownerId)) ?? 'UTC');

  return {
    list: (ownerId: string): Promise<VacationView[]> => vacations.list(ownerId),

    async create(ownerId: string, input: VacationCreate): Promise<VacationCreated> {
      const zone = await zoneOf(ownerId);
      const today = todayIn(zone, new Date(clock.now()));
      // A period that is already over changes nothing; one that started earlier is fine.
      if (input.endDate < today) throw fieldError(['endDate'], 'This period is already over');
      let vacation;
      try {
        vacation = await vacations.create(ownerId, {
          startDate: input.startDate,
          endDate: input.endDate,
          message: input.message ?? null,
        });
      } catch (error) {
        if (error instanceof ConflictError) {
          throw new ConflictError('This period overlaps another vacation');
        }
        throw error;
      }
      await onAvailabilityChange(ownerId);
      const range = {
        start: startOfLocalDay(parseLocalDate(input.startDate), zone),
        end: startOfLocalDay(addDays(parseLocalDate(input.endDate), 1), zone),
      };
      const inRange = await vacations.activeBookingsIn(ownerId, range);
      return {
        vacation,
        bookingsInRange: inRange.map((booking) => ({
          uid: booking.uid,
          startUtc: toIsoUtc(booking.start),
          title: booking.title,
        })),
      };
    },

    async remove(ownerId: string, id: string): Promise<void> {
      if (!(await vacations.remove(ownerId, id))) throw new NotFoundError('Vacation not found');
      await onAvailabilityChange(ownerId);
    },

    /** For the public profile: the vacation covering today in the owner's zone, if any. */
    async publicFor(ownerId: string, timeZone: string): Promise<PublicVacation | null> {
      const today = todayIn(timeZone, new Date(clock.now()));
      const current = await vacations.current(ownerId, today);
      return current === null ? null : { until: current.endDate, message: current.message };
    },
  };
}

export type VacationService = ReturnType<typeof createVacationService>;
