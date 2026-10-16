import { describe, expect, it } from 'vitest';

import { fromIsoUtc, parseZone } from '@scheduler/scheduling';

import type { CalendarEventInput } from '../../types';
import {
  createFakeCalendarProvider,
  createMemoryCalendarStore,
  FAKE_PRIMARY_CALENDAR,
  FAKE_SYNC_TOKEN,
} from '../fake-calendar-provider';

const auth = {
  getAccessToken: () => Promise.resolve('t'),
  forceRefresh: () => Promise.resolve('t'),
};
const CAL = FAKE_PRIMARY_CALENDAR.externalId;
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const at = fromIsoUtc;

const input = (overrides: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  bookingId: BOOKING,
  version: 1,
  summary: 'Intro',
  description: '',
  start: at('2026-10-05T10:00:00Z'),
  end: at('2026-10-05T10:30:00Z'),
  timeZone: parseZone('UTC'),
  attendees: [],
  location: null,
  conference: 'google_meet',
  sendUpdates: 'none',
  ...overrides,
});

describe('fake calendar provider', () => {
  it('lists the default calendar, or the seeded ones', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);

    expect(await fake.listCalendars(auth)).toEqual([FAKE_PRIMARY_CALENDAR]);
    await fake.seedCalendars([{ ...FAKE_PRIMARY_CALENDAR, name: 'Seeded' }]);
    expect((await fake.listCalendars(auth))[0]?.name).toBe('Seeded');
  });

  it('returns seeded busy events in a window, and as freeBusy', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);
    await fake.seedEvents(CAL, [
      { id: 'a', start: at('2026-10-05T10:00:00Z'), end: at('2026-10-05T11:00:00Z') },
      {
        id: 'b',
        start: at('2026-10-05T12:00:00Z'),
        end: at('2026-10-05T13:00:00Z'),
        transparency: 'transparent',
      },
      { id: 'c', start: at('2026-11-05T12:00:00Z'), end: at('2026-11-05T13:00:00Z') },
    ]);
    const window = { timeMin: at('2026-10-05T00:00:00Z'), timeMax: at('2026-10-06T00:00:00Z') };

    const page = await fake.listEventsPage(auth, CAL, window);
    const busy = await fake.freeBusy(auth, [CAL], { start: window.timeMin, end: window.timeMax });

    expect(page.events.map((e) => e.externalEventId)).toEqual(['a', 'b']);
    expect(busy.busy.get(CAL)).toEqual([
      { start: at('2026-10-05T10:00:00Z'), end: at('2026-10-05T11:00:00Z') },
    ]);
  });

  it('writes events idempotently, with a ready fake Meet link', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);

    const created = await fake.createEvent(auth, CAL, input());
    await expect(fake.createEvent(auth, CAL, input())).rejects.toMatchObject({
      name: 'ProviderConflictError',
    });
    const moved = await fake.updateEvent(
      auth,
      CAL,
      created.externalEventId,
      input({
        summary: 'Moved',
        start: at('2026-10-05T11:00:00Z'),
        end: at('2026-10-05T11:30:00Z'),
      }),
    );
    await fake.cancelEvent(auth, CAL, created.externalEventId, 'none');

    expect(created).toMatchObject({
      meetingUrl: `https://meet.fake/${created.externalEventId}`,
      conferenceStatus: 'success',
    });
    expect(moved.contentHash).not.toBe(created.contentHash);
    expect((await fake.getEvent(auth, CAL, created.externalEventId))?.status).toBe('cancelled');
    expect((await fake.findEventByBookingId(auth, CAL, BOOKING))?.externalEventId).toBe(
      created.externalEventId,
    );
    expect(await fake.getEvent(auth, CAL, 'missing')).toBeNull();
    await expect(fake.updateEvent(auth, CAL, 'missing', input())).rejects.toMatchObject({
      name: 'ProviderNotFoundError',
    });
  });

  it('adds a Meet on update when asked, and resets', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);
    const created = await fake.createEvent(auth, CAL, input({ conference: null }));

    const withMeet = await fake.updateEvent(auth, CAL, created.externalEventId, input(), {
      addConference: true,
    });
    await fake.reset();

    expect(withMeet.meetingUrl).toContain('meet.fake');
    expect(await fake.inspect(CAL)).toEqual([]);
    expect(await fake.findEventByBookingId(auth, CAL, BOOKING)).toBeNull();
  });
});

describe('fake OAuth client', () => {
  it('returns to the callback with a code, and grants every scope', async () => {
    const { createFakeOAuthClient, FAKE_ACCOUNT } = await import('../fake-oauth-client');
    const client = createFakeOAuthClient({ redirectUri: 'http://api.test/cb', now: () => 0 });

    const url = new URL(client.authorizeUrl({ state: 'st', codeChallenge: 'c' }));
    const tokens = await client.exchangeCode({ code: 'fake-code', codeVerifier: 'v' });

    expect(Object.fromEntries(url.searchParams)).toEqual({ code: 'fake-code', state: 'st' });
    expect(tokens.scopes).toContain('https://www.googleapis.com/auth/calendar.events');
    expect(await client.verifyIdToken('x')).toEqual(FAKE_ACCOUNT);
    expect((await client.refresh('r')).refreshToken).toBeNull();
    await expect(client.revoke('r')).resolves.toBeUndefined();
  });

  it('serves the whole current state as the delta, so incremental sync works without Google', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);
    await fake.seedEvents(CAL, [
      { id: 'a', start: at('2026-10-05T10:00:00Z'), end: at('2026-10-05T11:00:00Z') },
      { id: 'gone', start: 0, end: 1, status: 'cancelled' },
    ]);
    const created = await fake.createEvent(auth, CAL, input({ version: 3 }));

    const page = await fake.listEventChanges(auth, CAL, { syncToken: FAKE_SYNC_TOKEN });

    expect(page.nextSyncToken).toBe(FAKE_SYNC_TOKEN);
    expect(page.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'upsert', bookingVersion: null }),
        { type: 'removed', externalEventId: 'gone' },
        expect.objectContaining({ type: 'upsert', bookingVersion: 3 }),
      ]),
    );
    expect(created).toMatchObject({
      start: at('2026-10-05T10:00:00Z'),
      end: at('2026-10-05T10:30:00Z'),
      bookingVersion: 3,
    });
  });

  it('writes a block that syncs back with its block id, and refuses the same block twice', async () => {
    const fake = createFakeCalendarProvider(createMemoryCalendarStore(), () => 0);
    const block = {
      blockId: '4e2a9c7d-1b3f-4a5e-8c6d-9f0a1b2c3d4e',
      summary: 'Blocked',
      start: at('2026-10-05T14:00:00Z'),
      end: at('2026-10-05T15:00:00Z'),
      timeZone: parseZone('UTC'),
    };

    const ref = await fake.createBlockEvent(auth, CAL, block);
    const page = await fake.listEventsPage(auth, CAL, {
      timeMin: at('2026-10-05T00:00:00Z'),
      timeMax: at('2026-10-06T00:00:00Z'),
    });

    expect(ref.externalEventId).toBe('blk4e2a9c7d1b3f4a5e8c6d9f0a1b2c3d4e');
    expect(page.events).toEqual([
      expect.objectContaining({ externalEventId: ref.externalEventId, blockId: block.blockId }),
    ]);
    await expect(fake.createBlockEvent(auth, CAL, block)).rejects.toMatchObject({
      name: 'ProviderConflictError',
    });
  });
});
