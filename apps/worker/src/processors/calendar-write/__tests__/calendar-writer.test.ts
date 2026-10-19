import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { createGoogleCalendarProvider, tokenAad } from '@scheduler/integrations';
import { createGoogleMockState, googleHandlers } from '@scheduler/integrations/testing';
import type { GoogleMockState } from '@scheduler/integrations/testing';
import type { CalendarWriteSnapshot } from '@scheduler/jobs';
import { fromIsoUtc } from '@scheduler/scheduling';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import {
  createCalendar,
  createCalendarConnection,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma, getTestRedis, silentLogger } from '../../../__tests__/helpers';
import { createWorkerCalendarBackend } from '../../../calendar-backend';
import { fixedClock } from '../../../lib/clock';
import { createCalendarSyncRepository } from '../../calendar-sync/repository';
import { createCalendarWriter, MeetPendingError } from '../calendar-writer';
import type { DestinationResolver, WriteResult } from '../ports';
import { createCalendarWriteProcessor } from '../processor';
import { createDestinationRepository } from '../repository';

const NOW = fromIsoUtc('2026-10-05T08:00:00Z');
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const EVENT_ID = 'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10';
const CAL = 'jane@example.com';
const cipher = createTokenCipher(parseKeyring('1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=', 1));
const server = setupServer();

let prisma: PrismaClient;
let redis: Redis;
let google: GoogleMockState;
let ownerId: string;
let recorded: WriteResult[];
let failed: { error: string }[];
const pollMeet = vi.fn(() => Promise.resolve());

function writer(destinations: DestinationResolver = createDestinationRepository(prisma)) {
  const backend = createWorkerCalendarBackend({
    env: { CALENDAR_PROVIDER: 'google', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's' },
    redis,
    clock: fixedClock(NOW),
    cipher,
    tokenStore: createCalendarSyncRepository(prisma, fixedClock(NOW)).tokenStore,
    provider: createGoogleCalendarProvider({ sleep: () => Promise.resolve() }),
  });
  return createCalendarWriter({
    provider: backend.provider,
    tokens: backend.tokens,
    destinations,
    sink: {
      recorded: (result) => {
        recorded.push(result);
        return Promise.resolve();
      },
      failed: (failure) => {
        failed.push(failure);
        return Promise.resolve();
      },
    },
    pollMeet,
  });
}

const snapshot = (
  overrides: Partial<CalendarWriteSnapshot['event']> = {},
  version = 1,
): CalendarWriteSnapshot => ({
  bookingId: BOOKING,
  version,
  userId: ownerId,
  event: {
    summary: 'Intro with Sam',
    description: 'Booked via Schedulr',
    start: fromIsoUtc('2026-10-06T10:00:00Z'),
    end: fromIsoUtc('2026-10-06T10:30:00Z'),
    timeZone: 'Europe/London',
    attendees: [{ email: 'sam@example.com', displayName: 'Sam' }],
    location: null,
    conference: 'google_meet',
    ...overrides,
  },
});

beforeAll(() => {
  prisma = getTestPrisma();
  redis = getTestRedis();
  server.listen({ onUnhandledRequest: 'error' });
});

afterAll(async () => {
  server.close();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  recorded = [];
  failed = [];
  pollMeet.mockClear();
  google = createGoogleMockState({
    calendars: [{ id: CAL, summary: 'Jane', accessRole: 'owner', primary: true }],
  });
  server.use(...googleHandlers(google));
  ({
    user: { id: ownerId },
  } = await createOwner(prisma));
  const id = '11111111-1111-4111-8111-111111111111';
  const connection = await createCalendarConnection(prisma, ownerId, {
    id,
    encryptedAccessToken: cipher.encrypt('ya29.access', tokenAad(id, 'access')),
    encryptedRefreshToken: cipher.encrypt('1//refresh', tokenAad(id, 'refresh')),
    accessTokenExpiresAt: new Date(NOW + 3_600_000),
  });
  await createCalendar(prisma, connection, {
    externalId: CAL,
    isPrimary: true,
    isDestination: true,
  });
});

afterEach(() => {
  server.resetHandlers();
});

describe('a recurring series (Phase 13 M5)', () => {
  const SERIES = '5e1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
  const SERIES_EVENT = 'srs5e1c8a1e3f7e4c1a9b7a2a4f8f7b9c10';
  const seriesSnapshot = (recurrence: string[], version = 1): CalendarWriteSnapshot => ({
    ...snapshot({ recurrence }, version),
    seriesId: SERIES,
  });

  it('writes one event keyed by the series, with the rule, and records it as the series’', async () => {
    await writer().upsert(seriesSnapshot(['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6']));

    expect(google.inserts[0]?.body).toMatchObject({
      id: SERIES_EVENT,
      recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6'],
      extendedProperties: { private: { schedulerBookingId: BOOKING, schedulerSeriesId: SERIES } },
    });
    expect(recorded[0]).toMatchObject({ seriesId: SERIES, externalEventId: SERIES_EVENT });
    expect(pollMeet).toHaveBeenCalledWith(expect.objectContaining({ seriesId: SERIES }));
  });

  it('a cancelled date rewrites the same event with its EXDATE', async () => {
    await writer().upsert(seriesSnapshot(['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6']));

    await writer().upsert(
      seriesSnapshot(
        ['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6', 'EXDATE;TZID=Europe/London:20261013T110000'],
        2,
      ),
    );

    expect(google.inserts).toHaveLength(1);
    expect(google.patches).toHaveLength(1);
    expect(google.patches[0]?.body).toMatchObject({
      recurrence: [
        'RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6',
        'EXDATE;TZID=Europe/London:20261013T110000',
      ],
    });
  });

  it('cancels the series’ event, not a date’s', async () => {
    await writer().upsert(seriesSnapshot(['RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6']));

    await writer().cancel({ bookingId: BOOKING, seriesId: SERIES, version: 2, userId: ownerId });

    expect(google.events.get(SERIES_EVENT)?.status).toBe('cancelled');
  });
});

describe('upsert-event', () => {
  it('creates the event with the deterministic id, our private props and no invites', async () => {
    const result = await writer().upsert(snapshot());

    expect(google.inserts).toHaveLength(1);
    expect(google.inserts[0]?.query).toMatchObject({
      sendUpdates: 'none',
      conferenceDataVersion: '1',
    });
    expect(google.inserts[0]?.body).toMatchObject({
      id: EVENT_ID,
      extendedProperties: {
        private: {
          schedulerBookingId: BOOKING,
          schedulerVersion: '1',
          schedulerHash: expect.any(String),
        },
      },
    });
    expect(result).toMatchObject({
      externalEventId: EVENT_ID,
      calendarExternalId: CAL,
      conferenceStatus: 'pending',
      meetingUrl: null,
    });
    expect(pollMeet).toHaveBeenCalledWith({
      bookingId: BOOKING,
      version: 1,
      userId: ownerId,
      calendarExternalId: CAL,
      externalEventId: EVENT_ID,
    });
  });

  it('a retry after a lost response finds the event and inserts nothing twice', async () => {
    await writer().upsert(snapshot());

    await writer().upsert(snapshot());

    expect(google.inserts).toHaveLength(1);
    expect(google.patches).toHaveLength(0);
  });

  it('two concurrent creates end with one event (the 409 is handled)', async () => {
    await Promise.all([writer().upsert(snapshot()), writer().upsert(snapshot())]);

    expect([...google.events.values()].filter((e) => e.id === EVENT_ID)).toHaveLength(1);
    expect(recorded).toHaveLength(2);
  });

  it('patches a changed time, and sends nothing for an identical snapshot', async () => {
    await writer().upsert(snapshot());

    await writer().upsert(
      snapshot(
        { start: fromIsoUtc('2026-10-06T11:00:00Z'), end: fromIsoUtc('2026-10-06T11:30:00Z') },
        2,
      ),
    );
    await writer().upsert(
      snapshot(
        { start: fromIsoUtc('2026-10-06T11:00:00Z'), end: fromIsoUtc('2026-10-06T11:30:00Z') },
        2,
      ),
    );

    expect(google.patches).toHaveLength(1);
    expect(google.patches[0]?.body).toMatchObject({ start: { dateTime: '2026-10-06T11:00:00Z' } });
    // The Meet requested at create is kept: no second conference request.
    expect(google.patches[0]?.body).not.toHaveProperty('conferenceData');
  });

  it('revives a cancelled event with the same id instead of inserting', async () => {
    await writer().upsert(snapshot());
    await writer().cancel({ bookingId: BOOKING, version: 2, userId: ownerId });

    await writer().upsert(snapshot({}, 3));

    expect(google.inserts).toHaveLength(1);
    expect(google.patches.at(-1)?.body).toMatchObject({ status: 'confirmed' });
    expect(google.events.get(EVENT_ID)?.status).toBe('confirmed');
  });

  it('adds a Meet on update when the event has none yet', async () => {
    await writer().upsert(snapshot({ conference: null }));

    await writer().upsert(snapshot({}, 2));

    expect(google.patches[0]?.body).toMatchObject({
      conferenceData: { createRequest: { requestId: `${BOOKING}-v2` } },
    });
  });

  it('sends invites when the owner lets Google do it', async () => {
    await prisma.userCalendarSettings.create({
      data: { userId: ownerId, googleSendsInvites: true },
    });

    await writer().upsert(snapshot());
    await writer().upsert(snapshot({ summary: 'Changed' }, 2));
    await writer().cancel({ bookingId: BOOKING, version: 3, userId: ownerId });

    expect(google.inserts[0]?.query.sendUpdates).toBe('all');
    expect(google.patches[0]?.query.sendUpdates).toBe('all');
    expect(google.deletes[0]?.query.sendUpdates).toBe('all');
  });

  it('fails for good without a usable destination, and records why', async () => {
    await prisma.calendar.updateMany({ data: { isDestination: false } });

    await expect(writer().upsert(snapshot())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(failed).toEqual([{ bookingId: BOOKING, version: 1, error: 'no_destination' }]);
  });

  it('records why when the connection is removed during the write', async () => {
    const vanishing: DestinationResolver = {
      async resolve(userId) {
        const destination = await createDestinationRepository(prisma).resolve(userId);
        await prisma.calendarConnection.deleteMany();
        return destination;
      },
    };

    await expect(writer(vanishing).upsert(snapshot())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(failed).toEqual([{ bookingId: BOOKING, version: 1, error: 'no_destination' }]);
  });

  it('finds a legacy event through the private property', async () => {
    google.addEvent(CAL, {
      id: 'legacy123',
      start: { dateTime: '2026-10-06T10:00:00Z' },
      end: { dateTime: '2026-10-06T10:30:00Z' },
      extendedProperties: { private: { schedulerBookingId: BOOKING } },
    });

    const result = await writer().upsert({ ...snapshot(), legacy: true });

    expect(result.externalEventId).toBe('legacy123');
    expect(google.inserts).toHaveLength(0);
  });
});

describe('cancel-event', () => {
  it('deletes the event; an event already gone (410) counts as done', async () => {
    await writer().upsert(snapshot());

    await expect(
      writer().cancel({ bookingId: BOOKING, version: 2, userId: ownerId }),
    ).resolves.toEqual({ cancelled: true });
    await expect(
      writer().cancel({ bookingId: BOOKING, version: 3, userId: ownerId }),
    ).resolves.toEqual({ cancelled: true });
    expect(google.events.get(EVENT_ID)?.status).toBe('cancelled');
  });
});

describe('ensure-meet-link', () => {
  const poll = {
    bookingId: BOOKING,
    version: 1,
    calendarExternalId: CAL,
    externalEventId: EVENT_ID,
  };

  it('retries while pending, then records the meet.google.com link', async () => {
    await writer().upsert(snapshot());
    const requestIds = () =>
      google.inserts.map(
        (i) =>
          (i.body?.conferenceData as { createRequest: { requestId: string } }).createRequest
            .requestId,
      );

    await expect(writer().ensureMeetLink({ ...poll, userId: ownerId })).rejects.toBeInstanceOf(
      MeetPendingError,
    );
    google.completeConference(EVENT_ID, 'https://meet.google.com/abc-defg-hij');
    const result = await writer().ensureMeetLink({ ...poll, userId: ownerId });

    expect(result).toMatchObject({
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
    });
    expect(recorded.at(-1)?.meetingUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(requestIds()).toEqual([`${BOOKING}-v1`]);
  });

  it('records no link when Google gave up, and stops', async () => {
    await writer().upsert(snapshot());
    google.failConference(EVENT_ID);

    const result = await writer().ensureMeetLink({ ...poll, userId: ownerId });

    expect(result).toMatchObject({ meetingUrl: null, conferenceStatus: 'failure' });
  });
});

describe('calendar-write processor', () => {
  it('dispatches by job name and makes unknown jobs unrecoverable', async () => {
    const processor = createCalendarWriteProcessor(writer());
    const run = (name: string, data: unknown) =>
      processor({ name, data } as unknown as Job, { prisma, logger: silentLogger });

    await expect(run('upsert-event', snapshot())).resolves.toMatchObject({
      externalEventId: EVENT_ID,
    });
    await expect(
      run('cancel-event', { bookingId: BOOKING, version: 2, userId: ownerId }),
    ).resolves.toEqual({ cancelled: true });
    await expect(run('nope', {})).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
