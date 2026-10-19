import { normalize, parseZone } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';

import { ProviderConflictError, ProviderNotFoundError } from '../errors';
import { eventContentHash } from '../google-calendar/calendar-provider';
import { calendarEventIdFor, googleBlockEventIdFor } from '../google-calendar/event-id';
import type {
  CalendarProvider,
  ExternalBusyEvent,
  ExternalCalendar,
  ExternalEventChange,
  ExternalEventRef,
  SelfResponse,
} from '../types';

/** The slice of Redis the fake needs (api and worker share state through it). */
export interface FakeCalendarStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
}

export interface FakeEvent {
  id: string;
  start: EpochMs;
  end: EpochMs;
  status: 'confirmed' | 'cancelled';
  transparency: 'opaque' | 'transparent';
  isAllDay: boolean;
  selfResponse: SelfResponse | null;
  bookingId: string | null;
  /** Phase 9 M7: owner-blocked time (`createBlockEvent`). */
  blockId?: string | null | undefined;
  summary: string;
  meetingUrl: string | null;
  contentHash: string | null;
  /** Booking version we last wrote (events created through the provider). */
  version?: number | undefined;
  /** Phase 13 M5: a recurring series' rule lines (the fake never expands them). */
  recurrence?: readonly string[] | undefined;
}

export const FAKE_CALENDAR_PREFIX = 'fakecal';
const calendarsKey = `${FAKE_CALENDAR_PREFIX}:calendars`;
const eventsKey = (calendarId: string) => `${FAKE_CALENDAR_PREFIX}:events:${calendarId}`;
/** Phase 9: open push channels, channelId → { calendarId, resourceId }. */
const channelsKey = `${FAKE_CALENDAR_PREFIX}:channels`;
const MS_PER_SECOND = 1000;
/** The fake has no change log: every delta is the full current state (idempotent to apply). */
export const FAKE_SYNC_TOKEN = 'fake-sync';

interface FakeChannel {
  calendarId: string;
  resourceId: string;
}

export const FAKE_PRIMARY_CALENDAR: ExternalCalendar = {
  externalId: 'owner@fake.test',
  name: 'Fake calendar',
  color: '#2563eb',
  timeZone: parseZone('UTC'),
  isPrimary: true,
  accessRole: 'owner',
};

export interface FakeCalendarProvider extends CalendarProvider {
  seedCalendars(calendars: ExternalCalendar[]): Promise<void>;
  /** Adds busy events (missing fields default to an opaque, confirmed, timed event). */
  seedEvents(
    calendarId: string,
    events: (Partial<FakeEvent> & Pick<FakeEvent, 'id' | 'start' | 'end'>)[],
  ): Promise<void>;
  inspect(calendarId: string): Promise<FakeEvent[]>;
  reset(calendarIds?: readonly string[]): Promise<void>;
}

const toBusy = ({
  id,
  start,
  end,
  transparency,
  isAllDay,
  selfResponse,
  bookingId,
  blockId,
}: FakeEvent): ExternalBusyEvent => ({
  externalEventId: id,
  start,
  end,
  transparency,
  isAllDay,
  selfResponse,
  bookingId,
  blockId: blockId ?? null,
});

const toRef = (event: FakeEvent): ExternalEventRef => ({
  externalEventId: event.id,
  htmlLink: `https://calendar.fake/event/${event.id}`,
  status: event.status,
  meetingUrl: event.meetingUrl,
  conferenceStatus: event.meetingUrl === null ? 'none' : 'success',
  contentHash: event.contentHash,
  start: event.isAllDay ? null : event.start,
  end: event.isAllDay ? null : event.end,
  bookingVersion: event.version ?? null,
});

const toChange = (event: FakeEvent): ExternalEventChange =>
  event.status === 'cancelled'
    ? { type: 'removed', externalEventId: event.id }
    : { type: 'upsert', event: toBusy(event), bookingVersion: event.version ?? null };

/**
 * An in-Redis stand-in for Google (`CALENDAR_PROVIDER=fake`, never in production): E2E and dev
 * without a Google account. Meet links are `https://meet.fake/<event id>` and ready at once.
 */
export function createFakeCalendarProvider(
  store: FakeCalendarStore,
  /** Wall clock (epoch ms) for channel expirations; callers pass their injected clock. */
  now: () => number,
): FakeCalendarProvider {
  const read = async (calendarId: string): Promise<FakeEvent[]> =>
    JSON.parse((await store.get(eventsKey(calendarId))) ?? '[]') as FakeEvent[];
  const write = (calendarId: string, events: FakeEvent[]) =>
    store.set(eventsKey(calendarId), JSON.stringify(events));
  const find = async (calendarId: string, id: string) =>
    (await read(calendarId)).find((event) => event.id === id);

  const readChannels = async (): Promise<Record<string, FakeChannel>> =>
    JSON.parse((await store.get(channelsKey)) ?? '{}') as Record<string, FakeChannel>;

  async function upsert(calendarId: string, event: FakeEvent): Promise<FakeEvent> {
    const events = await read(calendarId);
    await write(calendarId, [...events.filter((e) => e.id !== event.id), event]);
    return event;
  }

  return {
    async listCalendars() {
      const stored = await store.get(calendarsKey);
      return stored === null ? [FAKE_PRIMARY_CALENDAR] : (JSON.parse(stored) as ExternalCalendar[]);
    },

    async listEventsPage(_auth, calendarId, { timeMin, timeMax }) {
      const events = (await read(calendarId)).filter(
        (event) => event.status === 'confirmed' && event.start < timeMax && event.end > timeMin,
      );
      return { events: events.map(toBusy), nextPageToken: null, nextSyncToken: FAKE_SYNC_TOKEN };
    },

    async listEventChanges(_auth, calendarId) {
      const changes = (await read(calendarId)).map(toChange);
      return { changes, nextPageToken: null, nextSyncToken: FAKE_SYNC_TOKEN };
    },

    async freeBusy(_auth, calendarIds, range) {
      const busy = new Map<string, Interval[]>();
      for (const id of calendarIds) {
        const events = (await read(id)).filter(
          (e) =>
            e.status === 'confirmed' &&
            e.transparency === 'opaque' &&
            e.start < range.end &&
            e.end > range.start,
        );
        busy.set(id, normalize(events.map(({ start, end }) => ({ start, end }))));
      }
      return { busy, failed: new Map() };
    },

    async createEvent(_auth, calendarId, input) {
      const id = calendarEventIdFor(input);
      if ((await find(calendarId, id)) !== undefined) throw new ProviderConflictError();
      const event = await upsert(calendarId, {
        id,
        start: input.start,
        end: input.end,
        status: 'confirmed',
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: input.bookingId,
        summary: input.summary,
        meetingUrl: input.conference === 'google_meet' ? `https://meet.fake/${id}` : null,
        contentHash: eventContentHash(input),
        version: input.version,
        ...(input.recurrence === undefined ? {} : { recurrence: input.recurrence }),
      });
      return toRef(event);
    },

    async updateEvent(_auth, calendarId, externalEventId, input, options = {}) {
      const current = await find(calendarId, externalEventId);
      if (current === undefined) throw new ProviderNotFoundError();
      const meetingUrl =
        current.meetingUrl ??
        (options.addConference === true ? `https://meet.fake/${current.id}` : null);
      const event = await upsert(calendarId, {
        ...current,
        start: input.start,
        end: input.end,
        status: 'confirmed',
        summary: input.summary,
        meetingUrl,
        contentHash: eventContentHash(input),
        version: input.version,
        ...(input.recurrence === undefined ? {} : { recurrence: input.recurrence }),
      });
      return toRef(event);
    },

    async createBlockEvent(_auth, calendarId, input) {
      const id = googleBlockEventIdFor(input.blockId);
      if ((await find(calendarId, id)) !== undefined) throw new ProviderConflictError();
      const event = await upsert(calendarId, {
        id,
        start: input.start,
        end: input.end,
        status: 'confirmed',
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: null,
        blockId: input.blockId,
        summary: input.summary,
        meetingUrl: null,
        contentHash: null,
      });
      return toRef(event);
    },

    async getEvent(_auth, calendarId, externalEventId) {
      const event = await find(calendarId, externalEventId);
      return event === undefined ? null : toRef(event);
    },

    async cancelEvent(_auth, calendarId, externalEventId) {
      const event = await find(calendarId, externalEventId);
      if (event !== undefined) await upsert(calendarId, { ...event, status: 'cancelled' });
    },

    /** Records the channel; the fake never posts notifications (tests call the webhook). */
    async watchEvents(_auth, calendarId, { channelId, ttlSeconds }) {
      const resourceId = `fake-resource-${calendarId}`;
      await store.set(
        channelsKey,
        JSON.stringify({ ...(await readChannels()), [channelId]: { calendarId, resourceId } }),
      );
      return { resourceId, expiresAt: now() + ttlSeconds * MS_PER_SECOND };
    },

    async stopChannel(_auth, { channelId }) {
      const { [channelId]: _stopped, ...rest } = await readChannels();
      await store.set(channelsKey, JSON.stringify(rest));
    },

    async findEventByBookingId(_auth, calendarId, bookingId) {
      const event = (await read(calendarId)).find((e) => e.bookingId === bookingId);
      return event === undefined ? null : toRef(event);
    },

    async seedCalendars(calendars) {
      await store.set(calendarsKey, JSON.stringify(calendars));
    },

    async seedEvents(calendarId, events) {
      for (const event of events) {
        await upsert(calendarId, {
          status: 'confirmed',
          transparency: 'opaque',
          isAllDay: false,
          selfResponse: null,
          bookingId: null,
          summary: 'Busy',
          meetingUrl: null,
          contentHash: null,
          ...event,
        });
      }
    },

    inspect: (calendarId) => read(calendarId),

    async reset(calendarIds = [FAKE_PRIMARY_CALENDAR.externalId]) {
      await store.set(calendarsKey, JSON.stringify([FAKE_PRIMARY_CALENDAR]));
      for (const id of calendarIds) await write(id, []);
    },
  };
}

/** A process-local store (unit tests, or a single process without Redis). */
export function createMemoryCalendarStore(): FakeCalendarStore {
  const values = new Map<string, string>();
  return {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => {
      values.set(key, value);
      return Promise.resolve('OK');
    },
  };
}
