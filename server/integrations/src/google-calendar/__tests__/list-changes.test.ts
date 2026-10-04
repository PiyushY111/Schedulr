import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { ProviderNotFoundError, ProviderSyncTokenExpiredError } from '../../errors';
import { createGoogleCalendarProvider } from '../calendar-provider';
import { GOOGLE_CALENDAR_BASE } from '../http';

import { fixture } from './fixtures';

/** Phase 9 M2: the token-based delta (`events.list?syncToken=`) and what it needs around it. */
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
const EVENTS = `${GOOGLE_CALENDAR_BASE}/calendars/:id/events`;

const capture = (respond: (query: URLSearchParams) => Response) => {
  const queries: URLSearchParams[] = [];
  server.use(
    http.get(EVENTS, ({ request }) => {
      const query = new URL(request.url).searchParams;
      queries.push(query);
      return respond(query);
    }),
  );
  return queries;
};

describe('listEventChanges', () => {
  it('asks for the delta with the same expansion parameters as the windowed import', async () => {
    const queries = capture(() => HttpResponse.json({ items: [], nextSyncToken: 'next-token' }));

    const page = await provider.listEventChanges(auth, 'jane@example.com', {
      syncToken: 'old-token',
    });

    expect(page).toEqual({ changes: [], nextPageToken: null, nextSyncToken: 'next-token' });
    const query = Object.fromEntries(queries[0] ?? []);
    expect(query).toEqual({
      syncToken: 'old-token',
      singleEvents: 'true',
      showDeleted: 'true',
      maxResults: '250',
    });
  });

  it('follows pages: the page token travels with the sync token', async () => {
    const queries = capture((query) =>
      query.get('pageToken') === 'p2'
        ? HttpResponse.json({ items: [], nextSyncToken: 'done' })
        : HttpResponse.json({ items: [], nextPageToken: 'p2' }),
    );

    const first = await provider.listEventChanges(auth, 'jane@example.com', { syncToken: 't' });
    const second = await provider.listEventChanges(auth, 'jane@example.com', {
      syncToken: 't',
      pageToken: 'p2',
    });

    expect(first).toMatchObject({ nextPageToken: 'p2', nextSyncToken: null });
    expect(second).toMatchObject({ nextPageToken: null, nextSyncToken: 'done' });
    expect(queries[1]?.get('syncToken')).toBe('t');
  });

  it('turns busy events into upserts and cancelled or never-busy events into removals', async () => {
    capture(() =>
      HttpResponse.json({
        timeZone: 'Europe/London',
        items: [
          fixture('event-timed'),
          fixture('event-cancelled'),
          fixture('event-working-location'),
          fixture('event-own-booking'),
        ],
        nextSyncToken: 'n',
      }),
    );

    const { changes } = await provider.listEventChanges(auth, 'jane@example.com', {
      syncToken: 't',
    });

    expect(changes.map((change) => change.type)).toEqual([
      'upsert',
      'removed',
      'removed',
      'upsert',
    ]);
    expect(changes[1]).toEqual({ type: 'removed', externalEventId: 'gone1' });
    expect(changes[3]).toMatchObject({
      type: 'upsert',
      bookingVersion: 1,
      event: {
        externalEventId: 'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
        bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
        start: fromIsoUtc('2026-10-05T12:00:00Z'),
      },
    });
    expect(changes[0]).toMatchObject({ type: 'upsert', bookingVersion: null });
  });

  it('reports a rejected sync token (410) apart from a missing calendar (404)', async () => {
    server.use(http.get(EVENTS, () => new HttpResponse(null, { status: 410 })));
    await expect(
      provider.listEventChanges(auth, 'jane@example.com', { syncToken: 'stale' }),
    ).rejects.toBeInstanceOf(ProviderSyncTokenExpiredError);

    server.use(http.get(EVENTS, () => new HttpResponse(null, { status: 404 })));
    await expect(
      provider.listEventChanges(auth, 'jane@example.com', { syncToken: 't' }),
    ).rejects.toBeInstanceOf(ProviderNotFoundError);
  });
});

describe('listEventsPage (sync-token compatible)', () => {
  it('does not send orderBy, which would keep Google from returning a sync token', async () => {
    const queries = capture(() => HttpResponse.json({ items: [], nextSyncToken: 's' }));

    await provider.listEventsPage(auth, 'jane@example.com', { timeMin: 0, timeMax: 1 });

    expect(queries[0]?.has('orderBy')).toBe(false);
  });
});

describe('getEvent', () => {
  it('returns the event’s times and the booking version we wrote, for drift checks', async () => {
    server.use(
      http.get(`${EVENTS}/:eventId`, () => HttpResponse.json(fixture('event-own-booking'))),
    );

    const ref = await provider.getEvent(auth, 'jane@example.com', 'sch0b1c');

    expect(ref).toMatchObject({
      start: fromIsoUtc('2026-10-05T12:00:00Z'),
      end: fromIsoUtc('2026-10-05T12:30:00Z'),
      bookingVersion: 1,
    });
  });
});
