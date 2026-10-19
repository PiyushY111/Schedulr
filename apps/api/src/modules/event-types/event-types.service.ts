import { ErrorCode, RESERVED_EVENT_SLUGS, slugify } from '@scheduler/shared';
import type { EventTypeCreate, EventTypeUpdate, Location } from '@scheduler/shared';

import { AppError, fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import { SlugTakenError } from './event-types.repository';
import type { EventTypeRepository, SlugChoice } from './event-types.repository';
import {
  candidatePrefix,
  copyBase,
  copySlugCandidates,
  copyTitle,
  firstFree,
  slugCandidates,
} from './slug';

/** A lost slug race is retried a few times before surfacing. */
const SLUG_ATTEMPTS = 3;

const notFound = () => new NotFoundError('Event type not found');

const slugTaken = (suggestion: string) =>
  new AppError(ErrorCode.SLUG_TAKEN, 409, 'This link is already used by another event type', {
    details: { suggestion },
  });

const GOOGLE_NOT_CONNECTED_MESSAGE =
  'Connect Google Calendar and choose a booking calendar before adding Google Meet';

/** Google Meet links are created on the destination calendar, so both must exist (M6). */
const meetNotReady = () =>
  new AppError(ErrorCode.GOOGLE_NOT_CONNECTED, 400, GOOGLE_NOT_CONNECTED_MESSAGE, {
    details: {
      field: 'locations',
      body: {
        formErrors: [],
        fieldErrors: { locations: [GOOGLE_NOT_CONNECTED_MESSAGE] },
        issues: [{ path: ['locations'], message: GOOGLE_NOT_CONNECTED_MESSAGE }],
      },
    },
  });

export interface HiddenEventTypeInput {
  title: string;
  durationMin: number;
  location: Location | null;
}

/** Whether the owner can have Google Meet locations right now. */
export type MeetReadiness = (ownerId: string) => Promise<boolean>;

const found = <T>(value: T | null): T => {
  if (value === null) throw notFound();
  return value;
};

/**
 * `onAvailabilityChange` runs after writes that change what can be booked (create, edit, toggle,
 * delete). Reordering and duplicating (the copy starts inactive) never change the public slots.
 */
export function createEventTypeService(
  eventTypes: EventTypeRepository,
  onAvailabilityChange: AvailabilityInvalidator = noInvalidation,
  meetReady: MeetReadiness = () => Promise.resolve(false),
  /** Phase 13 M6: a deleted event's waitlist ends (offers free their holds). */
  onDeleted: (ownerId: string, eventTypeId: string) => Promise<void> = () => Promise.resolve(),
) {
  const hasMeet = (locations: readonly Location[] | undefined) =>
    locations?.some((location) => location.kind === 'google_meet') ?? false;

  /**
   * Only a Meet being added is checked: an event that already has one stays editable while the
   * connection is broken (the UI warns about it instead).
   */
  async function checkLocations(
    ownerId: string,
    locations: readonly Location[] | undefined,
    existing: readonly Location[] = [],
  ) {
    if (!hasMeet(locations) || hasMeet(existing)) return;
    if (!(await meetReady(ownerId))) throw meetNotReady();
  }

  async function checkLocationUpdate(ownerId: string, id: string, patch: EventTypeUpdate) {
    if (!hasMeet(patch.locations)) return;
    const current = found(await eventTypes.findById(ownerId, id));
    await checkLocations(ownerId, patch.locations, current.locations);
  }

  const changed = async <T>(ownerId: string, value: T): Promise<T> => {
    await onAvailabilityChange(ownerId);
    return value;
  };

  const freeSlug = async (ownerId: string, candidates: () => Iterable<string>, base: string) =>
    firstFree(candidates(), [
      // Phase 13 M4: a title like "R" must not take the routing-form path segment.
      ...RESERVED_EVENT_SLUGS,
      ...(await eventTypes.slugsStartingWith(ownerId, candidatePrefix(base))),
    ]);

  /** The first free candidate, chosen by the repository under the owner lock. */
  const firstFreeOf = (candidates: () => Iterable<string>, base: string): SlugChoice => ({
    prefix: candidatePrefix(base),
    pick: (taken) => firstFree(candidates(), [...RESERVED_EVENT_SLUGS, ...taken]),
  });

  /** A slug update (not under the owner lock) can still take the chosen slug: pick again. */
  async function retryingSlug<T>(write: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await write();
      } catch (error) {
        if (!(error instanceof SlugTakenError) || attempt >= SLUG_ATTEMPTS) throw error;
      }
    }
  }

  /** An explicit slug is never changed silently: a clash is a 409 with a free suggestion. */
  async function withExplicitSlug<T>(ownerId: string, slug: string, write: () => Promise<T>) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof SlugTakenError)) throw error;
      throw slugTaken(await freeSlug(ownerId, () => slugCandidates(slug), slug));
    }
  }

  /**
   * Durations or default sent alone must still agree with the stored other half; a group event
   * (Phase 12) keeps exactly one duration.
   */
  async function checkDurations(ownerId: string, id: string, patch: EventTypeUpdate) {
    if (patch.durations === undefined && patch.defaultDuration === undefined) return;
    const current = found(await eventTypes.findById(ownerId, id));
    const durations = patch.durations ?? current.durations;
    const defaultDuration = patch.defaultDuration ?? current.defaultDuration;
    if (!durations.includes(defaultDuration)) {
      throw fieldError(['defaultDuration'], 'The default duration must be one of the durations');
    }
    if (current.kind === 'GROUP' && durations.length > 1) {
      throw fieldError(['durations'], 'A group event offers one duration');
    }
  }

  return {
    list: (ownerId: string) => eventTypes.list(ownerId),

    get: async (ownerId: string, id: string) => found(await eventTypes.findById(ownerId, id)),

    async create(ownerId: string, { slug, description, ...input }: EventTypeCreate) {
      await checkLocations(ownerId, input.locations);
      const create = (choice: SlugChoice) =>
        eventTypes.create(ownerId, { ...input, description: description ?? null, slug: choice });
      if (slug !== undefined) {
        return changed(ownerId, await withExplicitSlug(ownerId, slug, () => create(slug)));
      }
      const base = slugify(input.title);
      return changed(
        ownerId,
        await retryingSlug(() => create(firstFreeOf(() => slugCandidates(base), base))),
      );
    },

    async update(ownerId: string, id: string, patch: EventTypeUpdate) {
      await checkDurations(ownerId, id, patch);
      await checkLocationUpdate(ownerId, id, patch);
      const write = async () => found(await eventTypes.update(ownerId, id, patch));
      const saved = await (patch.slug === undefined
        ? write()
        : withExplicitSlug(ownerId, patch.slug, write));
      return changed(ownerId, saved);
    },

    setActive: async (ownerId: string, id: string, active: boolean) =>
      changed(ownerId, found(await eventTypes.setActive(ownerId, id, active))),

    async duplicate(ownerId: string, id: string) {
      const source = found(await eventTypes.findById(ownerId, id));
      const slug = firstFreeOf(() => copySlugCandidates(source.slug), copyBase(source.slug));
      return retryingSlug(async () =>
        found(await eventTypes.duplicate(ownerId, id, { slug, title: copyTitle(source.title) })),
      );
    },

    async delete(ownerId: string, id: string): Promise<void> {
      if (!(await eventTypes.softDelete(ownerId, id))) throw notFound();
      await onDeleted(ownerId, id);
      await onAvailabilityChange(ownerId);
    },

    /**
     * Phase 11 (D1): the hidden event type behind a one-off meeting or a poll. It carries the
     * title, duration and place, so bookings made through it reuse every booking feature; it is
     * never listed, never on the profile and never bookable by slug. Nothing public changes, so
     * no cache bump.
     */
    async createHiddenEventType(
      ownerId: string,
      { title, durationMin, location }: HiddenEventTypeInput,
    ): Promise<{ id: string }> {
      const locations = location === null ? [] : [location];
      await checkLocations(ownerId, locations);
      return eventTypes.createHidden(ownerId, { title, durationMin, locations });
    },

    async reorder(ownerId: string, ids: readonly string[]) {
      const reordered = await eventTypes.reorder(ownerId, ids);
      if (reordered === null) {
        throw new AppError(
          ErrorCode.ORDER_MISMATCH,
          400,
          'Send every event type exactly once; the list changed, so reload it',
        );
      }
      return reordered;
    },
  };
}

export type EventTypeService = ReturnType<typeof createEventTypeService>;
