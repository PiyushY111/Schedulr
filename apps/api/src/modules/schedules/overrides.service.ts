import { todayIn } from '@scheduler/shared';
import type { OverrideBulk } from '@scheduler/shared';

import { fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import type { OverrideRepository } from './overrides.repository';

export interface OverrideServiceDeps {
  overrides: OverrideRepository;
  now?: () => Date;
  /** Runs after every override write. */
  onAvailabilityChange?: AvailabilityInvalidator;
}

const scheduleNotFound = () => new NotFoundError('Schedule not found');

const found = <T>(value: T | null): T => {
  if (value === null) throw scheduleNotFound();
  return value;
};

export function createOverrideService({
  overrides,
  now = () => new Date(),
  onAvailabilityChange = noInvalidation,
}: OverrideServiceDeps) {
  return {
    list: async (ownerId: string, scheduleId: string, from: string, to: string) =>
      found(await overrides.list(ownerId, scheduleId, from, to)),

    /** Past dates (in the schedule's own zone) are refused: editing history only confuses. */
    async bulk(ownerId: string, scheduleId: string, { dates, ...value }: OverrideBulk) {
      const today = todayIn(found(await overrides.scheduleTimeZone(ownerId, scheduleId)), now());
      const past = dates.findIndex((date) => date < today);
      if (past !== -1) throw fieldError(['dates', past], 'This date is in the past');
      const saved = found(await overrides.upsertMany(ownerId, scheduleId, dates, value));
      await onAvailabilityChange(ownerId);
      return saved;
    },

    async deleteOne(ownerId: string, scheduleId: string, overrideId: string): Promise<void> {
      if (!(await overrides.deleteOne(ownerId, scheduleId, overrideId))) {
        throw new NotFoundError('Override not found');
      }
      await onAvailabilityChange(ownerId);
    },

    async deleteByDates(ownerId: string, scheduleId: string, dates: readonly string[]) {
      const deleted = found(await overrides.deleteByDates(ownerId, scheduleId, dates));
      await onAvailabilityChange(ownerId);
      return { deleted };
    },
  };
}

export type OverrideService = ReturnType<typeof createOverrideService>;
