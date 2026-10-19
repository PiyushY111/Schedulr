import { fromSettingsRow, todayIn, toSettingsRow } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';

import { fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import type { EventSettingsRepository } from './event-settings.repository';

const MINUTES_PER_DAY = 1440;
const MS_PER_DAY = 86_400_000;

const dayNumber = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`) / MS_PER_DAY;

/**
 * The booking window's length in minutes, or null when unbounded. Rolling business days span at
 * least as many calendar days, so `days` is a safe lower bound.
 */
function windowMinutes(window: EventSettings['window'], today: string): number | null {
  switch (window.type) {
    case 'ROLLING':
      return window.days * MINUTES_PER_DAY;
    case 'RANGE': {
      const from = Math.max(dayNumber(window.start), dayNumber(today));
      return (dayNumber(window.end) - from + 1) * MINUTES_PER_DAY;
    }
    case 'INDEFINITE':
      return null;
  }
}

export interface EventSettingsServiceDeps {
  settings: EventSettingsRepository;
  now?: () => Date;
  /** Runs after a settings save (they shape every slot). */
  onAvailabilityChange?: AvailabilityInvalidator;
}

const notFound = () => new NotFoundError('Event type not found');

export function createEventSettingsService({
  settings,
  now = () => new Date(),
  onAvailabilityChange = noInvalidation,
}: EventSettingsServiceDeps) {
  /** Rules that need stored data or the owner's clock (the shared schema checked the rest). */
  async function check(
    ownerId: string,
    input: EventSettings,
    {
      ownerTimeZone,
      durations,
      kind,
    }: { ownerTimeZone: string; durations: readonly number[]; kind: string },
  ) {
    // Phase 13: collective + group seats is out of scope (BUILD_PLAN).
    if (input.seats !== null && (kind === 'COLLECTIVE' || kind === 'ROUND_ROBIN')) {
      throw fieldError(['seats'], 'An event with several hosts cannot have seats');
    }
    if (input.seats !== null && durations.length > 1) {
      throw fieldError(['seats'], 'A group event offers one duration: remove the others first');
    }
    if (input.scheduleId !== null && !(await settings.scheduleExists(ownerId, input.scheduleId))) {
      throw fieldError(['scheduleId'], 'Schedule not found');
    }
    const today = todayIn(ownerTimeZone, now());
    if (input.window.type === 'RANGE' && input.window.end < today) {
      throw fieldError(['window', 'end'], 'The end date is in the past');
    }
    const window = windowMinutes(input.window, today);
    if (window !== null && input.minNoticeMin >= window) {
      throw fieldError(['minNoticeMin'], 'Minimum notice must be shorter than the booking window');
    }
  }

  return {
    async get(ownerId: string, eventTypeId: string): Promise<EventSettings> {
      const found = await settings.find(ownerId, eventTypeId);
      if (found === null) throw notFound();
      return fromSettingsRow(found.settings);
    },

    async replace(
      ownerId: string,
      eventTypeId: string,
      input: EventSettings,
    ): Promise<EventSettings> {
      const found = await settings.find(ownerId, eventTypeId);
      if (found === null) throw notFound();
      await check(ownerId, input, found);
      const saved = await settings.replace(ownerId, eventTypeId, toSettingsRow(input));
      if (saved === null) throw notFound();
      await onAvailabilityChange(ownerId);
      return fromSettingsRow(saved);
    },
  };
}

export type EventSettingsService = ReturnType<typeof createEventSettingsService>;
