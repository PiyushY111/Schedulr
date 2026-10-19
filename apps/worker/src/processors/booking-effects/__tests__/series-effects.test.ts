import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma } from '../../../__tests__/helpers';
import { createBookingEffectsRepository } from '../repository';

/** Phase 13 M5: what the worker reads of a series, and what it records of its Google event. */
const DATES = ['2026-10-05', '2026-10-12', '2026-10-19'];
const at = (date: string) => new Date(`${date}T10:00:00Z`);

let prisma: PrismaClient;
let ownerId: string;
let eventTypeId: string;
let seriesId: string;
let ids: string[];

beforeAll(() => {
  prisma = getTestPrisma();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma));
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
  ({ id: seriesId } = await prisma.recurringSeries.create({
    data: {
      eventTypeId,
      organizerId: ownerId,
      freq: 'WEEKLY',
      count: 3,
      rrule: 'FREQ=WEEKLY;INTERVAL=1;COUNT=3',
      timeZone: 'UTC',
      startLocal: '2026-10-05T10:00',
      icsUid: 'series-ics',
    },
  }));
  ids = [];
  for (const [index, date] of DATES.entries()) {
    const booking = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      { startUtc: at(date), seriesId, occurrenceIndex: index },
    );
    await createAttendee(prisma, booking.id, { name: 'Sam', email: 'sam@example.com' });
    ids.push(booking.id);
  }
});

const id = (index: number) => ids[index] ?? '';

describe('the series in a booking view', () => {
  it('lists the rule’s dates, each held by its own booking', async () => {
    const view = await createBookingEffectsRepository(prisma).load(id(1));

    expect(view?.occurrenceIndex).toBe(1);
    expect(view?.series).toMatchObject({
      id: seriesId,
      freq: 'WEEKLY',
      count: 3,
      timeZone: 'UTC',
      status: 'ACTIVE',
      anchorBookingId: id(0),
    });
    expect(view?.series?.dates.map((date) => [date.index, date.holderId, date.moved])).toEqual([
      [0, id(0), false],
      [1, id(1), false],
      [2, id(2), false],
    ]);
  });

  it('hands a rescheduled date to its detached booking, a chain rooted at itself', async () => {
    await prisma.booking.update({ where: { id: id(1) }, data: { status: 'RESCHEDULED' } });
    const moved = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      {
        startUtc: new Date('2026-10-13T15:00:00Z'),
        seriesId,
        recurrenceIdUtc: at('2026-10-12'),
        rescheduledFromId: id(1),
        icsUid: 'detached-ics',
      },
    );
    const again = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      {
        startUtc: new Date('2026-10-14T15:00:00Z'),
        seriesId,
        recurrenceIdUtc: at('2026-10-12'),
        rescheduledFromId: moved.id,
        icsUid: 'detached-ics',
        version: 2,
      },
    );
    await prisma.booking.update({ where: { id: moved.id }, data: { status: 'RESCHEDULED' } });

    const view = await createBookingEffectsRepository(prisma).load(again.id);

    expect(view?.occurrenceIndex).toBeNull();
    // The detached chain's Google event is keyed by its first row (not the rule date it left).
    expect(view?.rootBookingId).toBe(moved.id);
    expect(view?.series?.dates[1]).toMatchObject({
      holderId: again.id,
      holderStart: fromIsoUtc('2026-10-14T15:00:00Z'),
      moved: true,
    });
  });
});

describe('recording the series’ Google event', () => {
  const result = (version: number, meetingUrl: string | null) => ({
    bookingId: id(0),
    seriesId,
    version,
    externalEventId: 'srs-event',
    calendarExternalId: 'cal',
    htmlLink: 'https://calendar.google.com/x',
    meetingUrl,
    conferenceStatus: meetingUrl === null ? ('pending' as const) : ('success' as const),
  });

  it('stores the event and Meet link on the series and on its live dates', async () => {
    await prisma.booking.update({
      where: { id: id(2) },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'owner' },
    });

    await createBookingEffectsRepository(prisma).recordSeriesWrite(
      seriesId,
      result(1, 'https://meet.google.com/abc'),
    );

    expect(
      await prisma.recurringSeries.findUniqueOrThrow({ where: { id: seriesId } }),
    ).toMatchObject({
      externalEventId: 'srs-event',
      meetingUrl: 'https://meet.google.com/abc',
    });
    const urls = await prisma.booking.findMany({
      orderBy: { occurrenceIndex: 'asc' },
      select: { meetingUrl: true },
    });
    expect(urls.map((row) => row.meetingUrl)).toEqual([
      'https://meet.google.com/abc',
      'https://meet.google.com/abc',
      null,
    ]);
    expect(
      await prisma.bookingEvent.count({ where: { bookingId: id(0), type: 'CALENDAR_SYNCED' } }),
    ).toBe(1);
  });

  it('ignores an older version’s result', async () => {
    await prisma.recurringSeries.update({ where: { id: seriesId }, data: { version: 3 } });

    await createBookingEffectsRepository(prisma).recordSeriesWrite(seriesId, result(2, null));

    expect(
      (await prisma.recurringSeries.findUniqueOrThrow({ where: { id: seriesId } })).externalEventId,
    ).toBeNull();
  });

  it('records a failure on the first date, at its own version', async () => {
    await createBookingEffectsRepository(prisma).recordSeriesWriteFailure({
      bookingId: id(0),
      seriesId,
      error: 'no_destination',
    });

    const view = await createBookingEffectsRepository(prisma).load(id(0));
    expect(view?.calendarFailed).toBe(true);
  });
});
