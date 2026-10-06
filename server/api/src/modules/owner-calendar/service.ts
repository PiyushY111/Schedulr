import { createHash, randomUUID } from 'node:crypto';

import { googleBlockEventIdFor, ProviderConflictError } from '@scheduler/integrations';
import type { CalendarProvider, HolidayProvider, TokenManager } from '@scheduler/integrations';
import {
  addDays,
  applyOverrides,
  expandWorkingHours,
  fromIsoUtc,
  intersect,
  localDateOf,
  localDayBounds,
  MINUTE_MS,
  parseLocalDate,
  parseZone,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs, IanaZone, Interval, LocalDate, Weekday } from '@scheduler/scheduling';
import { idempotencyKeySchema } from '@scheduler/shared';
import type {
  CalendarBlockCreate,
  CalendarBlockCreated,
  CalendarBookingItem,
  CalendarItem,
  CalendarMeta,
  CalendarQuery,
  CalendarResponse,
  CalendarToday,
  PauseState,
  QuickBlockResult,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { ConflictError, fieldError, NotFoundError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';

import {
  blockItem,
  bookingItem,
  busyAndBlockItems,
  focusItems,
  holidayItems,
  sortItems,
  vacationItem,
} from './items';
import { noDestination, RECONNECT, translateProviderError } from './provider-errors';
import type {
  BlockCalendar,
  CalendarOwner,
  OwnerCalendarRow,
  StoredOverride,
  OwnerCalendarRepository,
} from './repository';

/** A meeting can be joined from this long before it starts until it ends. */
export const JOIN_EARLY_MS = 10 * MINUTE_MS;
/** "Block the rest of today" starts on the next quarter hour. */
export const BLOCK_ROUNDING_MS = 15 * MINUTE_MS;
export const DEFAULT_BLOCK_TITLE = 'Blocked';
export const REST_OF_TODAY_TITLE = 'Blocked (rest of today)';

export interface OwnerCalendarServiceDeps {
  calendar: OwnerCalendarRepository;
  provider: Pick<CalendarProvider, 'createBlockEvent' | 'getEvent' | 'cancelEvent'>;
  tokens: Pick<TokenManager, 'forConnection'>;
  holidays: Pick<HolidayProvider, 'list'>;
  clock: Clock;
  /** Runs after every write: blocks, pause and closed days all change the slots. */
  onAvailabilityChange?: AvailabilityInvalidator;
}

/**
 * A block id from the Idempotency-Key: the same owner and key always name the same block, so its
 * Google event id is the same too and a retried request meets a 409 instead of a duplicate.
 */
export function blockIdFor(ownerId: string, key: string): string {
  const hex = createHash('sha256').update(`block:${ownerId}:${key}`).digest('hex');
  // RFC 4122 shape (version 5 nibble, variant 10xx) so the uuid column accepts it.
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

interface BlockWrite {
  blockId: string;
  start: EpochMs;
  end: EpochMs;
  title: string;
  /** When the id's event was deleted earlier: write a new block (else a 409). */
  freshIdIfDeleted?: boolean;
}

/** Rounds up to the next multiple of `step` (zones are whole quarter hours from UTC). */
export const roundUp = (at: EpochMs, step: number): EpochMs => Math.ceil(at / step) * step;

/** The end of the last working-hours interval of `date`, or null on a day without hours. */
export function endOfWorkingDay(
  schedule: NonNullable<CalendarOwner['schedule']>,
  overrides: readonly StoredOverride[],
  date: LocalDate,
  zone: IanaZone,
): EpochMs | null {
  const day = localDayBounds(date, zone);
  const weekly = schedule.rules.map((rule) => ({ ...rule, weekday: rule.weekday as Weekday }));
  const dated = overrides.map((override) => ({
    ...override,
    date: parseLocalDate(override.date),
  }));
  const hours = intersect(applyOverrides(expandWorkingHours(weekly, zone, day), dated, zone), [
    day,
  ]);
  const last = hours.at(-1);
  return last === undefined ? null : last.end;
}

const latest = (values: readonly (EpochMs | null)[]): EpochMs | null =>
  values.reduce<EpochMs | null>(
    (max, value) => (value !== null && (max === null || value > max) ? value : max),
    null,
  );

function metaOf(owner: CalendarOwner, calendars: readonly OwnerCalendarRow[]): CalendarMeta {
  const shown = calendars.filter((calendar) => calendar.checkConflicts || calendar.isDestination);
  const destination = calendars.find((calendar) => calendar.isDestination);
  const lastSyncedAt = latest(shown.map((calendar) => calendar.lastSyncedAt));
  return {
    pausedAt: owner.pausedAt === null ? null : toIsoUtc(owner.pausedAt),
    calendars: shown.map((calendar) => ({
      calendarId: calendar.id,
      name: calendar.name,
      // A connection that needs reconnecting cannot sync, whatever the calendar last said.
      status: calendar.connectionActive ? calendar.syncStatus : 'ERROR',
      lastSyncedAt: calendar.lastSyncedAt === null ? null : toIsoUtc(calendar.lastSyncedAt),
    })),
    lastSyncedAt: lastSyncedAt === null ? null : toIsoUtc(lastSyncedAt),
    canBlock: destination?.connectionActive === true,
  };
}

/**
 * Phase 9 M7: the owner calendar. One read merges bookings, Google busy time, blocks, holidays,
 * vacations and focus blocks for a range (all UTC); blocks are Google events on the destination
 * calendar (decision D3), stored at once and confirmed by the next sync.
 */
export function createOwnerCalendarService({
  calendar: repository,
  provider,
  tokens,
  holidays,
  clock,
  onAvailabilityChange = noInvalidation,
}: OwnerCalendarServiceDeps) {
  const ownerOf = async (ownerId: string): Promise<CalendarOwner> => {
    const owner = await repository.owner(ownerId);
    if (owner === null) throw new NotFoundError('Owner not found');
    return owner;
  };

  /** `IN:2027-01-26:republic-day` → the provider's name, or a readable form of the slug. */
  const holidayNames = new Map<string, Map<string, string>>();
  const holidayName = (holidayKey: string): string => {
    const [country = '', date = '', slug = ''] = holidayKey.split(':');
    const listKey = `${country}:${date.slice(0, 4)}`;
    let names = holidayNames.get(listKey);
    if (names === undefined) {
      const year = Number(date.slice(0, 4));
      names = new Map(
        Number.isInteger(year)
          ? holidays.list(country, year).map((holiday) => [holiday.key, holiday.name])
          : [],
      );
      holidayNames.set(listKey, names);
    }
    const fallback = slug.replaceAll('-', ' ').replace(/^\w/, (first) => first.toUpperCase());
    return names.get(`${date}:${slug}`) ?? (fallback || 'Holiday');
  };

  async function itemsIn(
    ownerId: string,
    owner: CalendarOwner,
    range: Interval,
  ): Promise<{ items: CalendarItem[]; calendars: OwnerCalendarRow[] }> {
    const zone = parseZone(owner.timeZone);
    const scheduleZone = parseZone(owner.schedule?.timeZone ?? owner.timeZone);
    // One local day of slack each side: dates are filtered against `range` below.
    const fromDate = addDays(localDateOf(range.start, zone), -1);
    const toDate = addDays(localDateOf(range.end, zone), 1);

    const [bookings, calendars, busy, storedHolidays, vacations, focus] = await Promise.all([
      repository.bookingsIn(ownerId, range),
      repository.calendars(ownerId),
      repository.busyIn(ownerId, range),
      owner.schedule === null
        ? Promise.resolve([])
        : repository.holidaysIn(owner.schedule.id, fromDate, toDate),
      repository.vacationsIn(ownerId, fromDate, toDate),
      repository.focusRules(ownerId),
    ]);

    const bookingEventIds = new Set(
      bookings.flatMap(({ externalEventId: id }) => (id === null ? [] : [id])),
    );
    const visibleVacations = vacations.filter((vacation) => {
      const span = {
        start: localDayBounds(parseLocalDate(vacation.startDate), zone).start,
        end: localDayBounds(parseLocalDate(vacation.endDate), zone).end,
      };
      return span.start < range.end && range.start < span.end;
    });
    const items: CalendarItem[] = [
      ...bookings.map((booking) => bookingItem(booking, owner.name)),
      ...busyAndBlockItems(busy, calendars, bookingEventIds),
      ...holidayItems(
        storedHolidays.map((holiday) => ({
          date: holiday.date,
          name: holidayName(holiday.holidayKey),
        })),
        range,
        scheduleZone,
      ),
      ...visibleVacations.map(vacationItem),
      ...focusItems(focus, range, zone),
    ];
    return { items: sortItems(items, zone), calendars };
  }

  /** The destination calendar, ready to write to (else a 409 pointing at Integrations). */
  const writableDestination = async (ownerId: string): Promise<BlockCalendar> => {
    const destination = await repository.destination(ownerId);
    if (!destination?.writable) throw noDestination();
    if (!destination.connectionActive) throw new ConflictError(RECONNECT);
    return destination;
  };

  /** Creates the Google event, or (a retried request) answers with the one already there. */
  async function blockEvent(destination: BlockCalendar, zone: IanaZone, block: BlockWrite) {
    const auth = tokens.forConnection(destination.connectionId);
    const input = {
      blockId: block.blockId,
      summary: block.title,
      start: block.start,
      end: block.end,
      timeZone: zone,
    };
    try {
      const ref = await provider.createBlockEvent(auth, destination.externalId, input);
      return { ref, blockId: block.blockId, created: true };
    } catch (error) {
      if (!(error instanceof ProviderConflictError)) throw translateProviderError(error);
    }
    let ref;
    try {
      const eventId = googleBlockEventIdFor(block.blockId);
      ref = await provider.getEvent(auth, destination.externalId, eventId);
    } catch (error) {
      throw translateProviderError(error);
    }
    if (ref !== null && ref.status !== 'cancelled') {
      return { ref, blockId: block.blockId, created: false };
    }
    if (block.freshIdIfDeleted !== true) {
      throw new ConflictError('This block was deleted; send a new Idempotency-Key to block again');
    }
    // Google never lets an event id be inserted twice, so a deleted block needs a new id.
    const blockId = randomUUID();
    try {
      ref = await provider.createBlockEvent(auth, destination.externalId, { ...input, blockId });
    } catch (error) {
      throw translateProviderError(error);
    }
    return { ref, blockId, created: true };
  }

  async function writeBlock(
    ownerId: string,
    owner: CalendarOwner,
    block: BlockWrite,
  ): Promise<CalendarBlockCreated> {
    const destination = await writableDestination(ownerId);
    const { ref, blockId, created } = await blockEvent(
      destination,
      parseZone(owner.timeZone),
      block,
    );
    const stored = {
      externalEventId: ref.externalEventId,
      blockId,
      start: ref.start ?? block.start,
      end: ref.end ?? block.end,
    };
    await repository.upsertBlock(destination.id, stored);
    await onAvailabilityChange(ownerId);
    return { block: blockItem(stored), created };
  }

  return {
    /** `GET /calendar`: every item touching `[from, to)`, sorted, plus sync and pause state. */
    async range(ownerId: string, query: CalendarQuery): Promise<CalendarResponse> {
      const owner = await ownerOf(ownerId);
      const range = { start: fromIsoUtc(query.from), end: fromIsoUtc(query.to) };
      const { items, calendars } = await itemsIn(ownerId, owner, range);
      return { items, meta: metaOf(owner, calendars) };
    },

    /** `GET /calendar/today`: today (owner-local) and the next meeting, joinable or not. */
    async today(ownerId: string): Promise<CalendarToday> {
      const owner = await ownerOf(ownerId);
      const zone = parseZone(owner.timeZone);
      const now = clock.now();
      const date = localDateOf(now, zone);
      const { items } = await itemsIn(ownerId, owner, localDayBounds(date, zone));
      const next = items.find(
        (item): item is CalendarBookingItem =>
          item.kind === 'booking' && fromIsoUtc(item.endUtc) > now,
      );
      return {
        date,
        timeZone: owner.timeZone,
        pausedAt: owner.pausedAt === null ? null : toIsoUtc(owner.pausedAt),
        items,
        nextMeeting:
          next === undefined
            ? null
            : { ...next, joinable: now >= fromIsoUtc(next.startUtc) - JOIN_EARLY_MS },
      };
    },

    /** `POST /calendar/blocks`; idempotent per Idempotency-Key when one is sent. */
    async createBlock(
      ownerId: string,
      input: CalendarBlockCreate,
      idempotencyKey: string | undefined,
    ): Promise<CalendarBlockCreated> {
      let blockId: string = randomUUID();
      if (idempotencyKey !== undefined) {
        const key = idempotencyKeySchema.safeParse(idempotencyKey);
        if (!key.success) {
          throw fieldError(['Idempotency-Key'], key.error.issues[0]?.message ?? 'Invalid key');
        }
        blockId = blockIdFor(ownerId, key.data);
      }
      const owner = await ownerOf(ownerId);
      return writeBlock(ownerId, owner, {
        blockId,
        start: fromIsoUtc(input.startUtc),
        end: fromIsoUtc(input.endUtc),
        title: input.title === undefined || input.title === '' ? DEFAULT_BLOCK_TITLE : input.title,
      });
    },

    /** `DELETE /calendar/blocks/:externalEventId`: the Google event, then the stored row. */
    async deleteBlock(ownerId: string, externalEventId: string): Promise<void> {
      const block = await repository.findBlock(ownerId, externalEventId);
      if (block === null) throw new NotFoundError('Block not found');
      if (!block.calendar.connectionActive) throw new ConflictError(RECONNECT);
      try {
        await provider.cancelEvent(
          tokens.forConnection(block.calendar.connectionId),
          block.calendar.externalId,
          externalEventId,
          'none',
        );
      } catch (error) {
        throw translateProviderError(error);
      }
      await repository.deleteBlock(block.calendarId, externalEventId);
      await onAvailabilityChange(ownerId);
    },

    /** Decision D4: while paused the slot engine offers nothing. A second pause keeps the first. */
    async pause(ownerId: string): Promise<PauseState> {
      const pausedAt = await repository.pause(ownerId, clock.now());
      await onAvailabilityChange(ownerId);
      return { pausedAt: pausedAt === null ? null : toIsoUtc(pausedAt) };
    },

    async resume(ownerId: string): Promise<PauseState> {
      await repository.resume(ownerId);
      await onAvailabilityChange(ownerId);
      return { pausedAt: null };
    },

    /** Closes tomorrow (owner-local) on the default schedule; a date with an override keeps it. */
    async blockTomorrow(ownerId: string): Promise<QuickBlockResult> {
      const owner = await ownerOf(ownerId);
      if (owner.schedule === null) throw new ConflictError('Set up your availability first');
      const date = addDays(localDateOf(clock.now(), parseZone(owner.timeZone)), 1);
      const created = await repository.quickBlockDate(owner.schedule.id, date);
      if (created) await onAvailabilityChange(ownerId);
      return { created, date };
    },

    /**
     * Blocks from now (next quarter hour) to the end of today's working hours, as a block event.
     * A day without hours left is a no-op (`created: false`).
     */
    async blockRestOfToday(ownerId: string): Promise<QuickBlockResult> {
      const owner = await ownerOf(ownerId);
      const { schedule } = owner;
      if (schedule === null) return { created: false };
      const zone = parseZone(schedule.timeZone);
      const now = clock.now();
      const today = localDateOf(now, zone);
      const overrides = await repository.overridesOn(schedule.id, today);
      const end = endOfWorkingDay(schedule, overrides, today, zone);
      const start = roundUp(now, BLOCK_ROUNDING_MS);
      if (end === null || start >= end) return { created: false };
      const { block, created } = await writeBlock(ownerId, owner, {
        // One per day: pressing twice answers with the same block.
        blockId: blockIdFor(ownerId, `rest-of-today:${today}`),
        start,
        end,
        title: REST_OF_TODAY_TITLE,
        freshIdIfDeleted: true,
      });
      return { created, block };
    },
  };
}

export type OwnerCalendarService = ReturnType<typeof createOwnerCalendarService>;
