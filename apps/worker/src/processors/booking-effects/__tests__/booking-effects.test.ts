import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { MailerError } from '@scheduler/email-engine';
import type { MailerPort, OutboundEmail } from '@scheduler/email-engine';
import type {
  BookingEmailPayload,
  CalendarWriteSnapshot,
  CancelEventPayload,
} from '@scheduler/jobs';
import {
  createTokenCipher,
  DEV_TOKEN_ENCRYPTION_KEY_ID,
  DEV_TOKEN_ENCRYPTION_KEYS,
  parseKeyring,
} from '@scheduler/shared/crypto';
import {
  createAttendee,
  createBooking,
  createCalendar,
  createCalendarConnection,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma, getTestRedis, silentLogger } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { createBookingEmailHandler, WaitingForMeetLinkError } from '../../booking-email';
import { createOutboxRelayProcessor } from '../../outbox-relay';
import type { EffectSinks } from '../fan-out';
import { createBookingEffectsRepository } from '../repository';
import { createBookingWriteSink } from '../sink';

const cipher = createTokenCipher(
  parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, DEV_TOKEN_ENCRYPTION_KEY_ID),
);
const SETTINGS = {
  webUrl: 'https://app.test',
  apiUrl: 'https://api.test',
  organizerEmail: 'no-reply@scheduler.test',
};

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let ownerEmail: string;
let eventTypeId: string;
let slot = 0;

function recorder() {
  const calls = {
    upserts: [] as CalendarWriteSnapshot[],
    cancels: [] as CancelEventPayload[],
    emails: [] as BookingEmailPayload[],
    invalidations: [] as string[],
  };
  const sinks: EffectSinks = {
    upsertCalendar: (s) => Promise.resolve(calls.upserts.push(s)),
    cancelCalendar: (p) => Promise.resolve(calls.cancels.push(p)),
    email: (p) => Promise.resolve(calls.emails.push(p)),
    invalidate: (hostId, eventId) =>
      Promise.resolve(calls.invalidations.push(`${hostId}:${eventId}`)),
  };
  return { calls, sinks };
}

function fakeMailer(failure?: MailerError): MailerPort & { sent: OutboundEmail[] } {
  const sent: OutboundEmail[] = [];
  return {
    sent,
    send: (email) => {
      if (failure) return Promise.reject(failure);
      sent.push(email);
      return Promise.resolve({ messageId: `m${String(sent.length)}` });
    },
  };
}

const context = () => ({ prisma, logger: silentLogger });
const relayJob = { name: 'relay', data: {} } as Job;

async function booking(options: { meet?: boolean; destination?: boolean } = {}) {
  if (options.destination) {
    const connection = await createCalendarConnection(prisma, ownerId);
    await createCalendar(prisma, connection, { isDestination: true, accessRole: 'owner' });
  }
  const location = options.meet
    ? { kind: 'google_meet' }
    : { kind: 'in_person', address: '221B Baker Street' };
  // Each booking gets its own half hour: the exclusion constraint refuses overlaps for one host.
  slot += 1;
  const row = await createBooking(
    prisma,
    { hostId: ownerId, eventTypeId },
    {
      startUtc: new Date(Date.UTC(2026, 9, 5, 0, slot * 30)),
      title: 'Intro',
      location: { location, inviteePhone: null },
      createdAt: new Date(),
    },
  );
  await createAttendee(prisma, row.id, { name: 'Alice', email: 'alice@example.com' });
  await createAttendee(prisma, row.id, { name: 'kim', email: 'kim@example.com', isGuest: true });
  return row;
}

async function outbox(
  bookingId: string,
  type = 'booking.created',
  extra: Record<string, unknown> = {},
) {
  return prisma.domainEvent.create({
    data: {
      type,
      aggregateId: bookingId,
      payload: { bookingId, hostId: ownerId, version: 1, ...extra },
    },
  });
}

beforeAll(() => {
  prisma = getTestPrisma();
  redis = getTestRedis();
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  const { user } = await createOwner(prisma, { name: 'Piyush' });
  ({ id: ownerId, email: ownerEmail } = user);
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
});

describe('outbox relay', () => {
  it('fans a created booking out to the calendar, three emails and a cache bump, then marks it published', async () => {
    const row = await booking({ meet: true, destination: true });
    const event = await outbox(row.id, 'booking.created', {
      links: { manage: 'v1.x.y.z', ics: 'v1.a.b.c' },
    });
    const { calls, sinks } = recorder();

    const result = await createOutboxRelayProcessor({
      repository: createBookingEffectsRepository(prisma),
      sinks,
    })(relayJob, context());

    expect(result).toEqual({ published: 1, failed: 0 });
    expect(calls.upserts).toEqual([
      expect.objectContaining({
        bookingId: row.id,
        version: 1,
        userId: ownerId,
        event: expect.objectContaining({
          summary: 'Intro with Alice',
          conference: 'google_meet',
          location: null,
        }),
      }),
    ]);
    expect(calls.emails.map((e) => [e.audience, e.to, e.kind])).toEqual([
      ['invitee', 'alice@example.com', 'confirmation'],
      ['owner', ownerEmail, 'confirmation'],
      ['guest', 'kim@example.com', 'confirmation'],
    ]);
    expect(calls.emails[0]?.links).toEqual({ manage: 'v1.x.y.z', ics: 'v1.a.b.c' });
    expect(calls.emails[1]?.links).toBeUndefined();
    expect(calls.invalidations).toEqual([`${ownerId}:${event.id}`]);
    expect(
      (await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).publishedAt,
    ).not.toBeNull();
  });

  it('skips the calendar without a destination, and cancels with a cancel write', async () => {
    const repository = createBookingEffectsRepository(prisma);
    const plain = await booking();
    await outbox(plain.id);
    const first = recorder();
    await createOutboxRelayProcessor({ repository, sinks: first.sinks })(relayJob, context());

    const withCalendar = await booking({ destination: true });
    await outbox(withCalendar.id, 'booking.cancelled', { cancelledBy: 'owner' });
    const second = recorder();
    await createOutboxRelayProcessor({ repository, sinks: second.sinks })(relayJob, context());

    expect(first.calls.upserts).toEqual([]);
    expect(first.calls.emails).toHaveLength(3);
    expect(second.calls.cancels).toEqual([
      { bookingId: withCalendar.id, version: 1, userId: ownerId },
    ]);
    expect(second.calls.emails.map((e) => e.kind)).toEqual(['cancelled', 'cancelled', 'cancelled']);
  });

  it('publishes each event exactly once with three relays running at the same time', async () => {
    const rows = await Promise.all(Array.from({ length: 12 }, () => booking()));
    for (const row of rows) await outbox(row.id);
    const { calls, sinks } = recorder();
    const relay = createOutboxRelayProcessor({
      repository: createBookingEffectsRepository(prisma),
      sinks,
    });

    const results = await Promise.all([
      relay(relayJob, context()),
      relay(relayJob, context()),
      relay(relayJob, context()),
    ]);

    expect((results as { published: number }[]).reduce((sum, r) => sum + r.published, 0)).toBe(12);
    expect(calls.invalidations).toHaveLength(12);
    expect(new Set(calls.invalidations).size).toBe(12);
  });

  it('re-sends the same job ids after a crash before publishing (so BullMQ dedupes them)', async () => {
    const row = await booking();
    const event = await outbox(row.id);
    const first = recorder();
    const second = recorder();
    const repository = createBookingEffectsRepository(prisma);

    await createOutboxRelayProcessor({ repository, sinks: first.sinks })(relayJob, context());
    await prisma.domainEvent.update({ where: { id: event.id }, data: { publishedAt: null } });
    await createOutboxRelayProcessor({ repository, sinks: second.sinks })(relayJob, context());

    expect(second.calls).toEqual(first.calls);
  });

  it('skips events it can never handle, and counts a failing one for a retry', async () => {
    const row = await booking();
    await prisma.domainEvent.create({
      data: { type: 'booking.exploded', aggregateId: row.id, payload: {} },
    });
    const failing = await outbox(row.id);
    const sinks: EffectSinks = {
      ...recorder().sinks,
      invalidate: () => Promise.reject(new Error('redis down')),
    };

    const result = await createOutboxRelayProcessor({
      repository: createBookingEffectsRepository(prisma),
      sinks,
    })(relayJob, context());

    expect(result).toEqual({ published: 1, failed: 1 });
    expect(await prisma.domainEvent.findUniqueOrThrow({ where: { id: failing.id } })).toMatchObject(
      { publishedAt: null, attempts: 1 },
    );
  });
});

describe('calendar write sink', () => {
  it('stores the event id and Meet link on the version the write was for', async () => {
    const row = await booking({ meet: true });

    await createBookingWriteSink(createBookingEffectsRepository(prisma), silentLogger).recorded({
      bookingId: row.id,
      version: 1,
      externalEventId: 'sch123',
      calendarExternalId: 'me@example.com',
      htmlLink: 'https://calendar.google.test/e',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
    });

    expect(await prisma.booking.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      externalEventId: 'sch123',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
    });
    expect(
      (await prisma.bookingEvent.findMany({ where: { bookingId: row.id } })).map((e) => e.type),
    ).toEqual(['CALENDAR_SYNCED']);
  });
});

describe('booking emails', () => {
  const email = (
    bookingId: string,
    audience: 'invitee' | 'owner' = 'invitee',
    links?: BookingEmailPayload['links'],
  ): Job =>
    ({
      id: `mail_confirmation_${audience}_${bookingId}_v1_`,
      name: 'booking-email',
      data: {
        bookingId,
        version: 1,
        kind: 'confirmation',
        audience,
        to: audience === 'owner' ? ownerEmail : 'alice@example.com',
        ...(links ? { links } : {}),
      },
    }) as unknown as Job;
  const handler = (mailer: MailerPort, now = Date.now()) =>
    createBookingEmailHandler({
      repository: createBookingEffectsRepository(prisma),
      mailer,
      cipher,
      redis,
      clock: fixedClock(now),
      settings: SETTINGS,
    });

  it('waits for the Meet link, then sends it with the .ics and the decrypted manage link, once', async () => {
    const row = await booking({ meet: true, destination: true });
    const mailer = fakeMailer();
    const links = { manage: cipher.encrypt('manage-token', `booking:${row.id}:manage`) };

    await expect(
      handler(mailer)(email(row.id, 'invitee', links), context()),
    ).rejects.toBeInstanceOf(WaitingForMeetLinkError);
    await prisma.booking.update({
      where: { id: row.id },
      data: { meetingUrl: 'https://meet.google.com/abc-defg-hij' },
    });
    await handler(mailer)(email(row.id, 'invitee', links), context());
    const again = await handler(mailer)(email(row.id, 'invitee', links), context());

    expect(mailer.sent).toHaveLength(1);
    const [sent] = mailer.sent;
    expect(sent?.subject).toBe('Confirmed: Intro with Piyush');
    expect(sent?.text).toContain('https://meet.google.com/abc-defg-hij');
    expect(sent?.text).toContain('https://app.test/manage/manage-token');
    expect(sent?.attachments?.[0]).toMatchObject({ filename: 'meeting.ics', method: 'REQUEST' });
    expect(sent?.attachments?.[0]?.content).toContain(
      'LOCATION:https://meet.google.com/abc-defg-hij',
    );
    expect(again).toEqual({ status: 'already_sent' });
    expect(
      (await prisma.bookingEvent.findMany({ where: { bookingId: row.id } })).map((e) => e.type),
    ).toEqual(['EMAIL_SENT']);
  });

  it('still sends when the calendar write failed for good, saying the link will follow', async () => {
    const row = await booking({ meet: true, destination: true });
    await createBookingEffectsRepository(prisma).recordWriteFailure({
      bookingId: row.id,
      version: 1,
      error: 'no_destination',
    });
    const mailer = fakeMailer();

    await handler(mailer)(email(row.id, 'owner'), context());

    expect(mailer.sent[0]?.text).toContain('The video link will follow');
    expect(mailer.sent[0]?.text).toContain('Invitee: Alice');
    expect(
      (
        await prisma.bookingEvent.findMany({
          where: { bookingId: row.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((e) => e.type),
    ).toEqual(['CALENDAR_FAILED', 'EMAIL_SENT']);
  });

  it('stops waiting after a minute', async () => {
    const row = await booking({ meet: true, destination: true });
    const mailer = fakeMailer();

    await handler(mailer, Date.now() + 61_000)(email(row.id, 'owner'), context());

    expect(mailer.sent).toHaveLength(1);
  });

  it('records a permanent mail failure and gives up', async () => {
    const row = await booking();

    await expect(
      handler(fakeMailer(new MailerError('550 no such user', { permanent: true })))(
        email(row.id),
        context(),
      ),
    ).rejects.toThrow('550');

    expect(
      (await prisma.bookingEvent.findMany({ where: { bookingId: row.id } })).map((e) => e.type),
    ).toEqual(['EMAIL_FAILED']);
  });
});
