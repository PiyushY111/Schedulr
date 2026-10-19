import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { fromIsoUtc, parseZone } from '@scheduler/scheduling';

import { ProviderNotFoundError } from '../../errors';
import { createGoogleMockState, googleHandlers } from '../../testing/msw-google';
import type { CalendarEventInput } from '../../types';
import { createGoogleCalendarProvider, eventContentHash } from '../calendar-provider';
import { GOOGLE_CALENDAR_BASE } from '../http';

import { fixture } from './fixtures';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const auth = {
  getAccessToken: () => Promise.resolve('token'),
  forceRefresh: () => Promise.resolve('token'),
};
const provider = createGoogleCalendarProvider({ sleep: () => Promise.resolve() });
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOLIDAYS = 'team#holidays@group.v.calendar.google.com';

const input = (overrides: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  bookingId: BOOKING,
  version: 1,
  summary: 'Intro with Sam',
  description: 'Booked via Schedulr',
  start: fromIsoUtc('2026-10-05T12:00:00Z'),
  end: fromIsoUtc('2026-10-05T12:30:00Z'),
  timeZone: parseZone('Europe/London'),
  attendees: [{ email: 'sam@example.com', displayName: 'Sam' }],
  location: null,
  conference: 'google_meet',
  sendUpdates: 'none',
  ...overrides,
});

describe('listCalendars', () => {
  it('follows pages and maps each entry', async () => {
    const [first, ...rest] = (fixture('calendar-list') as { items: unknown[] }).items;
    server.use(
      http.get(`${GOOGLE_CALENDAR_BASE}/users/me/calendarList`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get('minAccessRole')).toBe('freeBusyReader');
        return url.searchParams.get('pageToken') === 'next'
          ? HttpResponse.json({ items: rest })
          : HttpResponse.json({ items: [first], nextPageToken: 'next' });
      }),
    );

    const calendars = await provider.listCalendars(auth);

    expect(calendars).toEqual([
      {
        externalId: 'jane@example.com',
        name: 'jane@example.com',
        color: '#9fe1e7',
        timeZone: 'Europe/London',
        isPrimary: true,
        accessRole: 'owner',
      },
      {
        externalId: HOLIDAYS,
        name: 'Holidays',
        color: '#f83a22',
        timeZone: 'Asia/Kolkata',
        isPrimary: false,
        accessRole: 'reader',
      },
      {
        externalId: 'boss@example.com',
        name: 'Boss',
        color: null,
        timeZone: 'America/New_York',
        isPrimary: false,
        accessRole: 'freeBusyReader',
      },
      {
        externalId: 'weird@example.com',
        name: 'No zone',
        color: null,
        timeZone: 'UTC',
        isPrimary: false,
        accessRole: 'writer',
      },
    ]);
  });
});

describe('listEventsPage', () => {
  it('returns nextPageToken until the last page, which carries the sync token', async () => {
    const pages: Record<string, string> = {
      '': 'events-page-1',
      'page-2': 'events-page-2',
      'page-3': 'events-page-3',
    };
    let query: URLSearchParams | undefined;
    server.use(
      http.get(`${GOOGLE_CALENDAR_BASE}/calendars/:id/events`, ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json(fixture(pages[query.get('pageToken') ?? ''] ?? 'events-page-1'));
      }),
    );
    const q = {
      timeMin: fromIsoUtc('2026-10-01T00:00:00Z'),
      timeMax: fromIsoUtc('2026-12-30T00:00:00Z'),
    };

    const first = await provider.listEventsPage(auth, 'jane@example.com', q);
    const second = await provider.listEventsPage(auth, 'jane@example.com', {
      ...q,
      pageToken: 'page-2',
    });
    const last = await provider.listEventsPage(auth, 'jane@example.com', {
      ...q,
      pageToken: 'page-3',
    });

    expect([first.nextPageToken, second.nextPageToken, last.nextPageToken]).toEqual([
      'page-2',
      'page-3',
      null,
    ]);
    expect(last).toMatchObject({ nextSyncToken: 'sync-abc', events: [] });
    expect(first.events.map((e) => e.externalEventId)).toEqual(['p1']);
    expect(Object.fromEntries(query ?? [])).toMatchObject({
      singleEvents: 'true',
      timeMin: '2026-10-01T00:00:00Z',
      timeMax: '2026-12-30T00:00:00Z',
      showDeleted: 'false',
      maxResults: '2500',
    });
  });

  it('URL-encodes calendar ids with # and @', async () => {
    let path = '';
    server.use(
      http.get(`${GOOGLE_CALENDAR_BASE}/calendars/:id/events`, ({ request }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json({ items: [] });
      }),
    );

    await provider.listEventsPage(auth, HOLIDAYS, { timeMin: 0, timeMax: 1 });

    expect(path).toBe(
      '/calendar/v3/calendars/team%23holidays%40group.v.calendar.google.com/events',
    );
  });
});

describe('freeBusy', () => {
  it('returns busy time per calendar and reports the ones that failed', async () => {
    server.use(
      http.post(`${GOOGLE_CALENDAR_BASE}/freeBusy`, () => HttpResponse.json(fixture('freebusy'))),
    );

    const result = await provider.freeBusy(auth, ['jane@example.com', HOLIDAYS], {
      start: fromIsoUtc('2026-10-05T00:00:00Z'),
      end: fromIsoUtc('2026-10-06T00:00:00Z'),
    });

    expect(result.busy.get('jane@example.com')).toEqual([
      { start: fromIsoUtc('2026-10-05T09:00:00Z'), end: fromIsoUtc('2026-10-05T10:00:00Z') },
      { start: fromIsoUtc('2026-10-05T13:00:00Z'), end: fromIsoUtc('2026-10-05T14:30:00Z') },
    ]);
    expect(result.busy.has(HOLIDAYS)).toBe(false);
    expect(result.failed.get(HOLIDAYS)).toBeInstanceOf(ProviderNotFoundError);
  });
});

describe('writing events (against the in-memory Google mock)', () => {
  it('creates with a deterministic id, a Meet request and our booking id', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));

    const ref = await provider.createEvent(auth, 'jane@example.com', input({ sendUpdates: 'all' }));

    const [insert] = state.inserts;
    expect(insert?.query).toMatchObject({ conferenceDataVersion: '1', sendUpdates: 'all' });
    expect(insert?.body).toMatchObject({
      id: 'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
      start: { dateTime: '2026-10-05T12:00:00Z', timeZone: 'Europe/London' },
      attendees: [{ email: 'sam@example.com', displayName: 'Sam' }],
      extendedProperties: { private: { schedulerBookingId: BOOKING, schedulerVersion: '1' } },
      conferenceData: {
        createRequest: {
          requestId: `${BOOKING}-v1`,
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    });
    expect(ref).toMatchObject({
      externalEventId: 'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
      status: 'confirmed',
      conferenceStatus: 'pending',
      meetingUrl: null,
    });
  });

  it('creates a series event with its own id, the rule and the series tag', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));
    const SERIES = '7a1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
    const recurrence = [
      'RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6',
      'EXDATE;TZID=Europe/London:20261019T120000',
    ];

    const ref = await provider.createEvent(
      auth,
      'jane@example.com',
      input({ seriesId: SERIES, recurrence }),
    );

    expect(state.inserts[0]?.body).toMatchObject({
      id: 'srs7a1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
      recurrence,
      extendedProperties: {
        private: { schedulerBookingId: BOOKING, schedulerSeriesId: SERIES },
      },
      conferenceData: { createRequest: { requestId: `${SERIES}-v1` } },
    });
    expect(ref.externalEventId).toBe('srs7a1c8a1e3f7e4c1a9b7a2a4f8f7b9c10');
  });

  it('hashes a series rule as content, and a single booking as before', () => {
    const series = { seriesId: '7a1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' };

    expect(
      eventContentHash(input({ ...series, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=6'] })),
    ).not.toBe(eventContentHash(input({ ...series, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=5'] })));
    expect(eventContentHash(input({ recurrence: undefined }))).toBe(eventContentHash(input()));
  });

  it('adds no conference without Meet and passes the location text', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));

    await provider.createEvent(
      auth,
      'jane@example.com',
      input({ conference: null, location: '221B Baker St' }),
    );

    expect(state.inserts[0]?.body).toMatchObject({ location: '221B Baker St' });
    expect(state.inserts[0]?.body).not.toHaveProperty('conferenceData');
  });

  it('a second create with the same id is a conflict (409)', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));
    await provider.createEvent(auth, 'jane@example.com', input());

    await expect(provider.createEvent(auth, 'jane@example.com', input())).rejects.toMatchObject({
      name: 'ProviderConflictError',
    });
  });

  it('creates a block as a private, opaque event tagged schedulerBlock, without notifications', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));
    const block = {
      blockId: '4E2A9C7D-1B3F-4A5E-8C6D-9F0A1B2C3D4E'.toLowerCase(),
      summary: 'Blocked',
      start: fromIsoUtc('2026-10-05T14:00:00Z'),
      end: fromIsoUtc('2026-10-05T15:00:00Z'),
      timeZone: parseZone('Europe/London'),
    };

    const ref = await provider.createBlockEvent(auth, 'jane@example.com', block);

    const [insert] = state.inserts;
    expect(insert?.query).toMatchObject({ sendUpdates: 'none' });
    expect(insert?.body).toMatchObject({
      id: 'blk4e2a9c7d1b3f4a5e8c6d9f0a1b2c3d4e',
      transparency: 'opaque',
      visibility: 'private',
      extendedProperties: {
        private: { schedulerBlock: 'true', schedulerBlockId: block.blockId },
      },
    });
    expect(insert?.body).not.toHaveProperty('attendees');
    expect(ref.externalEventId).toBe('blk4e2a9c7d1b3f4a5e8c6d9f0a1b2c3d4e');
    await expect(provider.createBlockEvent(auth, 'jane@example.com', block)).rejects.toMatchObject({
      name: 'ProviderConflictError',
    });
  });

  it('gets, updates, finds by booking id and cancels', async () => {
    const state = createGoogleMockState();
    server.use(...googleHandlers(state));
    const created = await provider.createEvent(auth, 'jane@example.com', input());
    state.completeConference(created.externalEventId, 'https://meet.google.com/abc-defg-hij');

    const fetched = await provider.getEvent(auth, 'jane@example.com', created.externalEventId);
    const updated = await provider.updateEvent(
      auth,
      'jane@example.com',
      created.externalEventId,
      input({ summary: 'Moved', version: 2 }),
    );
    const found = await provider.findEventByBookingId(auth, 'jane@example.com', BOOKING);
    await provider.cancelEvent(auth, 'jane@example.com', created.externalEventId, 'none');

    expect(fetched).toMatchObject({
      conferenceStatus: 'success',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
    });
    expect(state.events.get(created.externalEventId)?.summary).toBe('Moved');
    expect(updated.status).toBe('confirmed');
    expect(found?.externalEventId).toBe(created.externalEventId);
    expect(state.events.get(created.externalEventId)?.status).toBe('cancelled');
  });

  it('treats a missing event as null on get and as done on cancel (404/410)', async () => {
    server.use(...googleHandlers(createGoogleMockState()));

    await expect(provider.getEvent(auth, 'jane@example.com', 'nope')).resolves.toBeNull();
    await expect(
      provider.findEventByBookingId(auth, 'jane@example.com', BOOKING),
    ).resolves.toBeNull();
    await expect(
      provider.cancelEvent(auth, 'jane@example.com', 'nope', 'all'),
    ).resolves.toBeUndefined();
    server.use(
      http.delete(
        `${GOOGLE_CALENDAR_BASE}/calendars/:id/events/:eventId`,
        () => new HttpResponse(null, { status: 410 }),
      ),
    );
    await expect(
      provider.cancelEvent(auth, 'jane@example.com', 'gone', 'all'),
    ).resolves.toBeUndefined();
  });
});
