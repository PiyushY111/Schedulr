import { createHash } from 'node:crypto';

import { fromIsoUtc, isValidZone, parseZone, toIsoUtc } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';

import type { ProviderError } from '../errors';
import {
  ProviderNotFoundError,
  ProviderPermissionError,
  ProviderUnavailableError,
} from '../errors';
import { googleMeet } from '../google-meet/conferencing-provider';
import type {
  AccessTokenSource,
  CalendarBlockInput,
  CalendarEventInput,
  CalendarProvider,
  ExternalEventRef,
  FreeBusyResult,
} from '../types';

import { calendarEventIdFor, googleBlockEventIdFor } from './event-id';
import { createGoogleFetch } from './http';
import type { GoogleFetchOptions } from './http';
import { bookingVersionOf, createListEventChanges } from './list-changes';
import { mapCalendar } from './map-calendar';
import { mapEvent } from './map-event';
import { calendarListSchema, eventsListSchema, freeBusySchema, googleEventSchema } from './schemas';
import type { GoogleEvent } from './schemas';
import { createWatchApi } from './watch';

const LIST_PAGE_SIZE = '250';
const EVENTS_PAGE_SIZE = '2500';

const calendarPath = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}`;
const eventPath = (calendarId: string, eventId: string) =>
  `${calendarPath(calendarId)}/events/${encodeURIComponent(eventId)}`;

/** A stable digest of what we write, stored on the event so identical updates can be skipped. */
export function eventContentHash(input: CalendarEventInput): string {
  const { bookingId, summary, description, start, end, timeZone, attendees, location, conference } =
    input;
  const content = JSON.stringify([
    bookingId,
    // Phase 13 M5: a series' rule is content too (a cancelled date changes its EXDATEs). Single
    // bookings hash exactly as before.
    ...(input.seriesId === undefined ? [] : [input.seriesId, input.recurrence ?? []]),
    summary,
    description,
    start,
    end,
    timeZone,
    attendees,
    location,
    conference,
  ]);
  return createHash('sha256').update(content).digest('base64url').slice(0, 32);
}

function eventBody(input: CalendarEventInput) {
  return {
    summary: input.summary,
    description: input.description,
    start: { dateTime: toIsoUtc(input.start), timeZone: input.timeZone },
    end: { dateTime: toIsoUtc(input.end), timeZone: input.timeZone },
    attendees: input.attendees.map(({ email, displayName }) => ({
      email,
      ...(displayName === undefined ? {} : { displayName }),
    })),
    ...(input.location === null ? {} : { location: input.location }),
    ...(input.recurrence === undefined ? {} : { recurrence: [...input.recurrence] }),
    extendedProperties: {
      private: {
        schedulerBookingId: input.bookingId,
        ...(input.seriesId === undefined ? {} : { schedulerSeriesId: input.seriesId }),
        schedulerVersion: String(input.version),
        schedulerHash: eventContentHash(input),
      },
    },
  };
}

/**
 * Phase 9 M7 (decision D3): owner-blocked time. Private and opaque, with no attendees, so it
 * blocks slots like any busy event and nobody is notified; the tags let sync recognise it.
 */
function blockBody(input: CalendarBlockInput) {
  return {
    id: googleBlockEventIdFor(input.blockId),
    summary: input.summary,
    start: { dateTime: toIsoUtc(input.start), timeZone: input.timeZone },
    end: { dateTime: toIsoUtc(input.end), timeZone: input.timeZone },
    transparency: 'opaque',
    visibility: 'private',
    reminders: { useDefault: false },
    extendedProperties: {
      private: { schedulerBlock: 'true', schedulerBlockId: input.blockId },
    },
  };
}

/** A timed start/end (our events are always timed); all-day or unparseable → null. */
const timedInstant = (time: GoogleEvent['start']): number | null => {
  if (time?.dateTime === undefined) return null;
  try {
    return fromIsoUtc(time.dateTime);
  } catch {
    return null;
  }
};

export function toEventRef(event: GoogleEvent): ExternalEventRef {
  const conferenceStatus = googleMeet.status(event);
  return {
    externalEventId: event.id,
    htmlLink: event.htmlLink ?? '',
    status: event.status === 'cancelled' ? 'cancelled' : 'confirmed',
    meetingUrl: conferenceStatus === 'success' ? googleMeet.extractJoinUrl(event) : null,
    conferenceStatus,
    contentHash: event.extendedProperties?.private?.schedulerHash ?? null,
    start: timedInstant(event.start),
    end: timedInstant(event.end),
    bookingVersion: bookingVersionOf(event),
  };
}

const orNull = async <T>(call: Promise<T>): Promise<T | null> => {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ProviderNotFoundError) return null;
    throw error;
  }
};

function freeBusyError(reason: string | undefined): ProviderError {
  if (reason === 'notFound') return new ProviderNotFoundError();
  if (reason === 'forbidden' || reason === 'insufficientPermissions')
    return new ProviderPermissionError(reason);
  return new ProviderUnavailableError();
}

/** Google Calendar API v3 over plain `fetch` (decision D1). */
export function createGoogleCalendarProvider(options: GoogleFetchOptions = {}): CalendarProvider {
  const google = createGoogleFetch(options);
  const eventRequest = (
    auth: AccessTokenSource,
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    extra: object = {},
  ) => google({ auth, method, path, schema: googleEventSchema, schemaName: 'Event', ...extra });

  const watch = createWatchApi(google);

  return {
    watchEvents: watch.watchEvents,
    stopChannel: watch.stopChannel,
    listEventChanges: createListEventChanges(google),

    async listCalendars(auth) {
      const calendars = [];
      let pageToken: string | undefined;
      do {
        const page = await google({
          auth,
          method: 'GET',
          path: '/users/me/calendarList',
          query: {
            minAccessRole: 'freeBusyReader',
            showHidden: 'false',
            maxResults: LIST_PAGE_SIZE,
            pageToken,
          },
          schema: calendarListSchema,
          schemaName: 'CalendarList',
        });
        calendars.push(...page.items.map(mapCalendar));
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);
      return calendars;
    },

    async listEventsPage(auth, calendarId, { timeMin, timeMax, pageToken, showDeleted = false }) {
      const page = await google({
        auth,
        method: 'GET',
        path: `${calendarPath(calendarId)}/events`,
        query: {
          // No orderBy: Google returns no nextSyncToken with it (Phase 9 incremental sync).
          singleEvents: 'true',
          timeMin: toIsoUtc(timeMin),
          timeMax: toIsoUtc(timeMax),
          maxResults: EVENTS_PAGE_SIZE,
          showDeleted: String(showDeleted),
          pageToken,
        },
        schema: eventsListSchema,
        schemaName: 'EventsList',
      });
      const zone =
        page.timeZone !== undefined && isValidZone(page.timeZone)
          ? page.timeZone
          : parseZone('UTC');
      return {
        events: page.items.flatMap((event) => mapEvent(event, zone) ?? []),
        nextPageToken: page.nextPageToken ?? null,
        nextSyncToken: page.nextSyncToken ?? null,
      };
    },

    async freeBusy(auth, calendarIds, range: Interval): Promise<FreeBusyResult> {
      const response = await google({
        auth,
        method: 'POST',
        path: '/freeBusy',
        body: {
          timeMin: toIsoUtc(range.start),
          timeMax: toIsoUtc(range.end),
          items: calendarIds.map((id) => ({ id })),
        },
        schema: freeBusySchema,
        schemaName: 'FreeBusy',
      });
      const result: FreeBusyResult = { busy: new Map(), failed: new Map() };
      for (const id of calendarIds) {
        const entry = response.calendars[id];
        if (entry === undefined || (entry.errors?.length ?? 0) > 0) {
          result.failed.set(id, freeBusyError(entry?.errors?.[0]?.reason));
          continue;
        }
        result.busy.set(
          id,
          entry.busy.map((busy) => ({ start: fromIsoUtc(busy.start), end: fromIsoUtc(busy.end) })),
        );
      }
      return result;
    },

    async createEvent(auth, calendarId, input) {
      const event = await eventRequest(auth, 'POST', `${calendarPath(calendarId)}/events`, {
        query: { conferenceDataVersion: '1', sendUpdates: input.sendUpdates },
        body: {
          id: calendarEventIdFor(input),
          ...eventBody(input),
          ...(input.conference === 'google_meet'
            ? {
                conferenceData: googleMeet.createRequest(
                  input.seriesId ?? input.bookingId,
                  input.version,
                ),
              }
            : {}),
        },
      });
      return toEventRef(event);
    },

    async updateEvent(auth, calendarId, externalEventId, input, options = {}) {
      const event = await eventRequest(auth, 'PATCH', eventPath(calendarId, externalEventId), {
        query: { conferenceDataVersion: '1', sendUpdates: input.sendUpdates },
        body: {
          // Also revives an event we cancelled earlier: Google never lets an id be inserted twice.
          status: 'confirmed',
          ...eventBody(input),
          ...(options.addConference === true
            ? {
                conferenceData: googleMeet.createRequest(
                  input.seriesId ?? input.bookingId,
                  input.version,
                ),
              }
            : {}),
        },
      });
      return toEventRef(event);
    },

    async createBlockEvent(auth, calendarId, input) {
      const event = await eventRequest(auth, 'POST', `${calendarPath(calendarId)}/events`, {
        query: { sendUpdates: 'none' },
        body: blockBody(input),
      });
      return toEventRef(event);
    },

    async getEvent(auth, calendarId, externalEventId) {
      const event = await orNull(eventRequest(auth, 'GET', eventPath(calendarId, externalEventId)));
      return event === null ? null : toEventRef(event);
    },

    async cancelEvent(auth, calendarId, externalEventId, sendUpdates) {
      await orNull(
        google({
          auth,
          method: 'DELETE',
          path: eventPath(calendarId, externalEventId),
          query: { sendUpdates },
        }),
      );
    },

    async findEventByBookingId(auth, calendarId, bookingId) {
      const page = await google({
        auth,
        method: 'GET',
        path: `${calendarPath(calendarId)}/events`,
        query: {
          privateExtendedProperty: `schedulerBookingId=${bookingId}`,
          showDeleted: 'true',
          maxResults: '1',
        },
        schema: eventsListSchema,
        schemaName: 'EventsList',
      });
      const [event] = page.items;
      return event === undefined ? null : toEventRef(event);
    },
  };
}
