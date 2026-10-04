import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import { createEmailQueue, createSendEmail, templateRenderer } from '@scheduler/email-engine';
import type { SendEmail } from '@scheduler/email-engine';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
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
import type { EffectSinks, ReminderEffect } from '../fan-out';
import { createBookingEffectsRepository } from '../repository';
import { createBookingWriteSink } from '../sink';

const cipher = createTokenCipher(
  parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, DEV_TOKEN_ENCRYPTION_KEY_ID),
);
const SETTINGS = {
  webUrl: 'https://app.test',
  apiUrl: 'https://api.test',
  organizerEmail: 'no-reply@scheduler.test',
  senderName: 'Scheduler',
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
    reminders: [] as ReminderEffect[],
  };
  const sinks: EffectSinks = {
    upsertCalendar: (s) => Promise.resolve(calls.upserts.push(s)),
    cancelCalendar: (p) => Promise.resolve(calls.cancels.push(p)),
    email: (p) => Promise.resolve(calls.emails.push(p)),
    invalidate: (hostId, eventId) =>
      Promise.resolve(calls.invalidations.push(`${hostId}:${eventId}`)),
    reminders: (effect) => Promise.resolve(calls.reminders.push(effect)),
  };
  return { calls, sinks };
}

/** The real engine over the test database; delivery (the mailer's job) is a no-op here. */
function engine(now: number): SendEmail {
  return createSendEmail({
    store: createPrismaEmailStore(prisma),
    queue: createEmailQueue({
      name: 'email-delivery',
      add: () => Promise.resolve(),
      getJob: () => Promise.resolve(undefined),
    }),
    renderer: templateRenderer,
    clock: { now: () => now },
    logger: silentLogger,
    sender: {
      fromEmail: 'notifications@scheduler.test',
      fromName: 'Scheduler',
      domain: 'scheduler.test',
    },
  });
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
    expect(calls.reminders).toEqual([{ action: 'schedule', bookingId: row.id }]);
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

describe('reminder effects (Phase 7 M7)', () => {
  it('a reschedule moves the reminders from the old booking to the new one; a cancel removes them', async () => {
    const repository = createBookingEffectsRepository(prisma);
    const old = await booking();
    const moved = await booking();
    await outbox(moved.id, 'booking.rescheduled', { previousBookingId: old.id });
    await outbox(moved.id, 'booking.cancelled', { cancelledBy: 'invitee' });
    const { calls, sinks } = recorder();

    await createOutboxRelayProcessor({ repository, sinks })(relayJob, context());

    expect(calls.reminders).toEqual([
      { action: 'reschedule', previousBookingId: old.id, bookingId: moved.id },
      { action: 'cancel', bookingId: moved.id },
    ]);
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

describe('booking emails (through the Phase 7 engine)', () => {
  type Kind = BookingEmailPayload['kind'];
  type Audience = BookingEmailPayload['audience'];
  const email = (
    bookingId: string,
    audience: Audience = 'invitee',
    links?: BookingEmailPayload['links'],
    kind: Kind = 'confirmation',
  ): Job =>
    ({
      id: `mail_${kind}_${audience}_${bookingId}_v1_`,
      name: 'booking-email',
      data: {
        bookingId,
        version: 1,
        kind,
        audience,
        to:
          audience === 'owner'
            ? ownerEmail
            : audience === 'guest'
              ? 'kim@example.com'
              : 'alice@example.com',
        ...(links ? { links } : {}),
      },
    }) as unknown as Job;
  const handler = (now = Date.now()) =>
    createBookingEmailHandler({
      repository: createBookingEffectsRepository(prisma),
      sendEmail: engine(now),
      cancelPending: (bookingId, keys, at) =>
        createPrismaEmailStore(prisma).cancelPending(bookingId, keys, at),
      cipher,
      clock: fixedClock(now),
      settings: SETTINGS,
    });
  const messages = (bookingId: string) =>
    prisma.emailMessage.findMany({ where: { bookingId }, orderBy: { createdAt: 'asc' } });

  it('waits for the Meet link, then stores it with the invite and the decrypted manage link, once', async () => {
    const row = await booking({ meet: true, destination: true });
    const links = { manage: cipher.encrypt('manage-token', `booking:${row.id}:manage`) };

    await expect(handler()(email(row.id, 'invitee', links), context())).rejects.toBeInstanceOf(
      WaitingForMeetLinkError,
    );
    await prisma.booking.update({
      where: { id: row.id },
      data: { meetingUrl: 'https://meet.google.com/abc-defg-hij' },
    });
    const first = await handler()(email(row.id, 'invitee', links), context());
    const again = await handler()(email(row.id, 'invitee', links), context());

    const [stored, ...rest] = await messages(row.id);
    expect(rest).toEqual([]);
    expect(stored).toMatchObject({
      templateKey: 'booking.confirmed.invitee',
      category: 'TRANSACTIONAL',
      toEmail: 'alice@example.com',
      subject: 'Confirmed: Intro with Piyush',
      dedupeKey: `booking:${row.id}:confirmed:invitee`,
      fromName: 'Piyush via Scheduler',
      replyTo: ownerEmail,
      icsMethod: 'REQUEST',
    });
    expect(stored?.textBody).toContain('https://meet.google.com/abc-defg-hij');
    expect(stored?.textBody).toContain('https://app.test/manage/manage-token');
    expect(stored?.icsBody).toContain('LOCATION:https://meet.google.com/abc-defg-hij');
    expect(first).toMatchObject({ deduped: false });
    expect(again).toMatchObject({ deduped: true, messageId: stored?.id });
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

    await handler()(email(row.id, 'owner'), context());

    const [stored] = await messages(row.id);
    expect(stored).toMatchObject({
      templateKey: 'booking.confirmed.owner',
      replyTo: 'alice@example.com',
    });
    expect(stored?.textBody).toMatch(/link will follow/i);
    expect(stored?.textBody).toContain('Alice (alice@example.com)');
    expect(stored?.textBody).toContain(`https://app.test/app/bookings?booking=${row.uid}`);
  });

  it('stops waiting after a minute', async () => {
    const row = await booking({ meet: true, destination: true });

    await handler(Date.now() + 61_000)(email(row.id, 'owner'), context());

    expect(await messages(row.id)).toHaveLength(1);
  });

  it('a guest gets the invitee confirmation without a manage link, keyed by address', async () => {
    const row = await booking();

    await handler()(email(row.id, 'guest'), context());

    const [stored] = await messages(row.id);
    expect(stored).toMatchObject({
      toEmail: 'kim@example.com',
      dedupeKey: `booking:${row.id}:confirmed:guest:kim@example.com`,
    });
    expect(stored?.textBody).not.toContain('Reschedule or cancel');
  });

  it('two reschedules make two messages per audience (the sequence differs)', async () => {
    const original = await booking();
    const moved = await booking();
    await prisma.booking.update({ where: { id: original.id }, data: { status: 'RESCHEDULED' } });
    await prisma.booking.update({
      where: { id: moved.id },
      data: { rescheduledFromId: original.id, icsSequence: 1 },
    });

    for (const audience of ['invitee', 'owner'] as const)
      await handler()(email(moved.id, audience, undefined, 'rescheduled'), context());
    await prisma.booking.update({ where: { id: moved.id }, data: { icsSequence: 2 } });
    for (const audience of ['invitee', 'owner'] as const)
      await handler()(email(moved.id, audience, undefined, 'rescheduled'), context());

    const stored = await messages(moved.id);
    expect(stored.map((m) => m.dedupeKey)).toEqual([
      `booking:${moved.id}:rescheduled:1:invitee`,
      `booking:${moved.id}:rescheduled:1:owner`,
      `booking:${moved.id}:rescheduled:2:invitee`,
      `booking:${moved.id}:rescheduled:2:owner`,
    ]);
    expect(stored[0]?.textBody).toMatch(/Previously: .+/);
  });

  it('a cancellation carries METHOD:CANCEL and cancels the pending stale mail', async () => {
    const row = await booking();
    await handler()(email(row.id), context());
    const [confirmation] = await messages(row.id);
    await prisma.emailMessage.update({
      where: { id: confirmation?.id ?? '' },
      data: { status: 'DEFERRED' },
    });
    await prisma.booking.update({
      where: { id: row.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: 'invitee',
        cancelReason: 'Clash',
      },
    });

    await handler()(email(row.id, 'owner', undefined, 'cancelled'), context());

    const stored = await messages(row.id);
    expect(stored.find((m) => m.id === confirmation?.id)?.status).toBe('CANCELLED');
    const cancellation = stored.find((m) => m.templateKey === 'booking.cancelled');
    expect(cancellation).toMatchObject({
      icsMethod: 'CANCEL',
      dedupeKey: `booking:${row.id}:cancelled:owner`,
    });
    expect(cancellation?.icsBody).toContain('METHOD:CANCEL');
    expect(cancellation?.textBody).toContain('Reason: Clash');
  });

  it('records invalid email data as a failure and gives up', async () => {
    const row = await booking();
    await prisma.booking.update({ where: { id: row.id }, data: { inviteeTimeZone: 'Not/AZone' } });

    await expect(handler()(email(row.id), context())).rejects.toThrow(/recipientTimeZone/);

    expect(
      (await prisma.bookingEvent.findMany({ where: { bookingId: row.id } })).map((e) => e.type),
    ).toEqual(['EMAIL_FAILED']);
  });

  it('a missing booking is unrecoverable', async () => {
    await expect(
      handler()(email('00000000-0000-4000-8000-000000000000'), context()),
    ).rejects.toThrow('booking_missing');
  });
});
