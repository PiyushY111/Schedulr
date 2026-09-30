import { http, HttpResponse } from 'msw';
import type { HttpHandler } from 'msw';

import { fromIsoUtc } from '@scheduler/scheduling';

import { GOOGLE_CALENDAR_BASE } from '../google-calendar/http';

/** A Google event as the mock stores it (the API's JSON shape). */
export interface MockEvent {
  id: string;
  calendarId: string;
  status: 'confirmed' | 'cancelled';
  htmlLink: string;
  summary?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  transparency?: string;
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string> };
  conferenceData?: {
    createRequest?: {
      requestId?: string;
      conferenceSolutionKey?: { type: string };
      status?: { statusCode: string };
    };
    entryPoints?: { entryPointType: string; uri: string }[];
  };
  hangoutLink?: string;
  [key: string]: unknown;
}

export interface MockCalendar {
  id: string;
  summary: string;
  timeZone?: string;
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  primary?: boolean;
  backgroundColor?: string;
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: Record<string, unknown> | undefined;
}

/** A canned failure for the next `times` requests matching `method` + a path substring. */
export interface MockFailure {
  method: string;
  pathIncludes: string;
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  times: number;
}

export interface GoogleMockState {
  calendars: MockCalendar[];
  events: Map<string, MockEvent>;
  inserts: RecordedRequest[];
  patches: RecordedRequest[];
  deletes: RecordedRequest[];
  /** Every calendar-API request, in order. */
  requests: RecordedRequest[];
  failures: MockFailure[];
  /** Events per page when listing (to test pagination). */
  pageSize: number;
  /** Seeds a busy event on `calendarId`. */
  addEvent(calendarId: string, event: Partial<MockEvent> & { id: string }): MockEvent;
  /** Google finished creating the Meet: the event gets a video entry point. */
  completeConference(eventId: string, url: string): void;
  failConference(eventId: string): void;
  fail(failure: Omit<MockFailure, 'times'> & { times?: number }): void;
}

export function createGoogleMockState(
  init: { calendars?: MockCalendar[]; pageSize?: number } = {},
): GoogleMockState {
  const events = new Map<string, MockEvent>();
  const state: GoogleMockState = {
    calendars: init.calendars ?? [],
    events,
    inserts: [],
    patches: [],
    deletes: [],
    requests: [],
    failures: [],
    pageSize: init.pageSize ?? 250,
    addEvent(calendarId, event) {
      const stored: MockEvent = {
        status: 'confirmed',
        htmlLink: `https://calendar.google.com/event?eid=${event.id}`,
        ...event,
        calendarId,
      };
      events.set(event.id, stored);
      return stored;
    },
    completeConference(eventId, url) {
      const event = events.get(eventId);
      if (event === undefined) throw new Error(`No mock event ${eventId}`);
      event.conferenceData = {
        ...event.conferenceData,
        createRequest: {
          ...event.conferenceData?.createRequest,
          status: { statusCode: 'success' },
        },
        entryPoints: [{ entryPointType: 'video', uri: url }],
      };
      event.hangoutLink = url;
    },
    failConference(eventId) {
      const event = events.get(eventId);
      if (event?.conferenceData?.createRequest === undefined)
        throw new Error(`No pending conference on ${eventId}`);
      event.conferenceData.createRequest.status = { statusCode: 'failure' };
    },
    fail({ times = 1, ...failure }) {
      state.failures.push({ ...failure, times });
    },
  };
  return state;
}

const queryOf = (url: URL) => Object.fromEntries(url.searchParams);

function takeFailure(state: GoogleMockState, method: string, path: string): Response | undefined {
  const failure = state.failures.find(
    (f) => f.method === method && path.includes(f.pathIncludes) && f.times > 0,
  );
  if (failure === undefined) return undefined;
  failure.times -= 1;
  const init = {
    status: failure.status,
    ...(failure.headers === undefined ? {} : { headers: failure.headers }),
  };
  return failure.body === undefined
    ? new HttpResponse(null, init)
    : HttpResponse.json(failure.body, init);
}

/** What Google returns for an event: our fields plus a Meet request that starts `pending`. */
function stored(calendarId: string, body: Record<string, unknown>): MockEvent {
  const event = {
    ...body,
    calendarId,
    status: 'confirmed',
    htmlLink: `https://calendar.google.com/event?eid=${String(body.id)}`,
  } as MockEvent;
  if (event.conferenceData?.createRequest !== undefined) {
    event.conferenceData = {
      createRequest: { ...event.conferenceData.createRequest, status: { statusCode: 'pending' } },
    };
  }
  return event;
}

const instantOf = (time: MockEvent['start']) =>
  fromIsoUtc(time?.dateTime ?? `${time?.date ?? '1970-01-01'}T00:00:00Z`);

/** Overlaps the query window (all-day dates read as UTC midnights: close enough for a mock). */
const inWindow = (event: MockEvent, timeMin: string | null, timeMax: string | null) =>
  (timeMax === null || instantOf(event.start) < fromIsoUtc(timeMax)) &&
  (timeMin === null || instantOf(event.end) > fromIsoUtc(timeMin));

/**
 * MSW handlers acting as a small, stateful Google Calendar: list calendars, list events (paged,
 * windowed, by private property), insert (409 on a reused id), get, patch, delete, freeBusy.
 */
export function googleHandlers(state: GoogleMockState): HttpHandler[] {
  const record = (list: RecordedRequest[], request: Request, body?: Record<string, unknown>) => {
    const url = new URL(request.url);
    const entry = {
      method: request.method,
      path: decodeURIComponent(url.pathname),
      query: queryOf(url),
      body,
    };
    list.push(entry);
    state.requests.push(entry);
    return entry;
  };
  const guard = (request: Request) =>
    takeFailure(state, request.method, decodeURIComponent(new URL(request.url).pathname));

  return [
    http.get(`${GOOGLE_CALENDAR_BASE}/users/me/calendarList`, ({ request }) => {
      state.requests.push({
        method: 'GET',
        path: '/users/me/calendarList',
        query: queryOf(new URL(request.url)),
        body: undefined,
      });
      return guard(request) ?? HttpResponse.json({ items: state.calendars });
    }),

    http.get(`${GOOGLE_CALENDAR_BASE}/calendars/:calendarId/events`, ({ request, params }) => {
      const url = new URL(request.url);
      state.requests.push({
        method: 'GET',
        path: url.pathname,
        query: queryOf(url),
        body: undefined,
      });
      const failure = guard(request);
      if (failure) return failure;
      const calendarId = String(params.calendarId);
      if (!state.calendars.some((c) => c.id === calendarId) && state.calendars.length > 0) {
        return HttpResponse.json({ error: { errors: [{ reason: 'notFound' }] } }, { status: 404 });
      }
      const property = url.searchParams.get('privateExtendedProperty');
      const showDeleted = url.searchParams.get('showDeleted') === 'true';
      const all = [...state.events.values()].filter((event) => {
        if (event.calendarId !== calendarId) return false;
        if (property !== null) {
          const [key = '', value] = property.split('=');
          return event.extendedProperties?.private?.[key] === value;
        }
        return (
          (showDeleted || event.status !== 'cancelled') &&
          inWindow(event, url.searchParams.get('timeMin'), url.searchParams.get('timeMax'))
        );
      });
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      const items = all.slice(offset, offset + state.pageSize);
      const next =
        offset + state.pageSize < all.length ? String(offset + state.pageSize) : undefined;
      return HttpResponse.json({
        timeZone: state.calendars.find((c) => c.id === calendarId)?.timeZone ?? 'UTC',
        items,
        ...(next === undefined ? { nextSyncToken: `sync-${calendarId}` } : { nextPageToken: next }),
      });
    }),

    http.post(
      `${GOOGLE_CALENDAR_BASE}/calendars/:calendarId/events`,
      async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        record(state.inserts, request, body);
        const failure = guard(request);
        if (failure) return failure;
        if (state.events.has(String(body.id))) {
          return HttpResponse.json(
            { error: { errors: [{ reason: 'duplicate' }] } },
            { status: 409 },
          );
        }
        const event = stored(String(params.calendarId), body);
        state.events.set(event.id, event);
        return HttpResponse.json(event);
      },
    ),

    http.get(
      `${GOOGLE_CALENDAR_BASE}/calendars/:calendarId/events/:eventId`,
      ({ request, params }) => {
        state.requests.push({
          method: 'GET',
          path: new URL(request.url).pathname,
          query: {},
          body: undefined,
        });
        const failure = guard(request);
        if (failure) return failure;
        const event = state.events.get(String(params.eventId));
        return event === undefined
          ? new HttpResponse(null, { status: 404 })
          : HttpResponse.json(event);
      },
    ),

    http.patch(
      `${GOOGLE_CALENDAR_BASE}/calendars/:calendarId/events/:eventId`,
      async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        record(state.patches, request, body);
        const failure = guard(request);
        if (failure) return failure;
        const current = state.events.get(String(params.eventId));
        if (current === undefined) return new HttpResponse(null, { status: 404 });
        const { conferenceData: _requested, ...rest } = body;
        const conferenceData =
          body.conferenceData !== undefined && current.conferenceData === undefined
            ? stored(current.calendarId, body).conferenceData
            : current.conferenceData;
        const next = {
          ...current,
          ...rest,
          ...(conferenceData === undefined ? {} : { conferenceData }),
        } as MockEvent;
        state.events.set(current.id, next);
        return HttpResponse.json(next);
      },
    ),

    http.delete(
      `${GOOGLE_CALENDAR_BASE}/calendars/:calendarId/events/:eventId`,
      ({ request, params }) => {
        record(state.deletes, request);
        const failure = guard(request);
        if (failure) return failure;
        const event = state.events.get(String(params.eventId));
        if (event === undefined || event.status === 'cancelled')
          return new HttpResponse(null, { status: 410 });
        event.status = 'cancelled';
        return new HttpResponse(null, { status: 204 });
      },
    ),

    http.post(`${GOOGLE_CALENDAR_BASE}/freeBusy`, async ({ request }) => {
      const body = (await request.json()) as {
        timeMin: string;
        timeMax: string;
        items: { id: string }[];
      };
      record([], request, body);
      const failure = guard(request);
      if (failure) return failure;
      const calendars = Object.fromEntries(
        body.items.map(({ id }) => {
          if (!state.calendars.some((c) => c.id === id))
            return [id, { busy: [], errors: [{ domain: 'global', reason: 'notFound' }] }];
          const busy = [...state.events.values()]
            .filter(
              (e) =>
                e.calendarId === id &&
                e.status !== 'cancelled' &&
                e.transparency !== 'transparent' &&
                inWindow(e, body.timeMin, body.timeMax),
            )
            .map((e) => ({ start: e.start?.dateTime ?? '', end: e.end?.dateTime ?? '' }));
          return [id, { busy }];
        }),
      );
      return HttpResponse.json({ timeMin: body.timeMin, timeMax: body.timeMax, calendars });
    }),
  ];
}
