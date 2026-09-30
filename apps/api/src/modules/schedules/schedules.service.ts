import { ErrorCode } from '@scheduler/shared';
import type { ScheduleCreate, ScheduleUpdate, WeeklyRule } from '@scheduler/shared';

import { AppError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import type { ScheduleRepository } from './schedules.repository';

export interface ScheduleServiceDeps {
  schedules: ScheduleRepository;
  logger: Logger;
  /** Runs after every schedule write (the first schedule becomes the default). */
  onAvailabilityChange?: AvailabilityInvalidator;
}

const notFound = () => new NotFoundError('Schedule not found');

export function createScheduleService({
  schedules,
  logger,
  onAvailabilityChange = noInvalidation,
}: ScheduleServiceDeps) {
  const found = <T>(value: T | null): T => {
    if (value === null) throw notFound();
    return value;
  };
  const changed = async <T>(ownerId: string, value: T | null): Promise<T> => {
    const saved = found(value);
    await onAvailabilityChange(ownerId);
    return saved;
  };

  return {
    /**
     * Gives a new owner "Working hours". Never fails signup: the owner can create a schedule,
     * and `pnpm db:seed` backfills it.
     */
    async ensureDefault(ownerId: string, timeZone: string): Promise<void> {
      try {
        await schedules.ensureDefault(ownerId, timeZone);
      } catch (error) {
        logger.error({ err: error, userId: ownerId }, 'Could not create the default schedule');
      }
    },

    list: (ownerId: string) => schedules.list(ownerId),

    get: async (ownerId: string, id: string) => found(await schedules.findById(ownerId, id)),

    async create(ownerId: string, { copyFromId, ...input }: ScheduleCreate) {
      const rules =
        copyFromId === undefined ? [] : found(await schedules.findById(ownerId, copyFromId)).rules;
      return changed(ownerId, await schedules.create(ownerId, { ...input, rules }));
    },

    update: async (ownerId: string, id: string, patch: ScheduleUpdate) =>
      changed(ownerId, await schedules.update(ownerId, id, patch)),

    replaceRules: async (ownerId: string, id: string, rules: WeeklyRule[]) =>
      changed(ownerId, await schedules.replaceRules(ownerId, id, rules)),

    setDefault: async (ownerId: string, id: string) =>
      changed(ownerId, await schedules.setDefault(ownerId, id)),

    async delete(ownerId: string, id: string): Promise<void> {
      const outcome = await schedules.delete(ownerId, id);
      if (outcome === 'not-found') throw notFound();
      if (outcome === 'is-default') {
        throw new AppError(
          ErrorCode.SCHEDULE_IS_DEFAULT,
          409,
          'Make another schedule the default before deleting this one',
        );
      }
      await onAvailabilityChange(ownerId);
    },
  };
}

export type ScheduleService = ReturnType<typeof createScheduleService>;
