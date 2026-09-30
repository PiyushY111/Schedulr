import { randomBytes, randomUUID } from 'node:crypto';

import type { Attendee, Booking, Prisma, PrismaClient, Question } from '@scheduler/db';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const UID_LENGTH = 22;
const MINUTE_MS = 60_000;

/** 22 base62 characters, like the API's booking uids (a little modulo bias is fine in tests). */
export const testBookingUid = (): string =>
  Array.from(randomBytes(UID_LENGTH), (byte) => BASE62[byte % BASE62.length]).join('');

export type BookingFixture = Partial<
  Omit<Prisma.BookingUncheckedCreateInput, 'hostId' | 'eventTypeId'>
> & {
  /** Defaults to 30 minutes; `endUtc` follows unless given. */
  startUtc?: Date;
};

/**
 * A CONFIRMED booking of `eventTypeId` hosted by `hostId`. Always an INSERT (never upsert), so
 * the exclusion constraint fires as it does for the API.
 */
export function createBooking(
  prisma: PrismaClient,
  { hostId, eventTypeId }: { hostId: string; eventTypeId: string },
  overrides: BookingFixture = {},
): Promise<Booking> {
  const durationMin = overrides.durationMin ?? 30;
  const startUtc = overrides.startUtc ?? new Date(Date.UTC(2026, 9, 5, 10));
  const endUtc = overrides.endUtc ?? new Date(startUtc.getTime() + durationMin * MINUTE_MS);
  return prisma.booking.create({
    data: {
      uid: testBookingUid(),
      hostId,
      eventTypeId,
      inviteeTimeZone: 'UTC',
      title: 'Meeting',
      icsUid: `${randomUUID()}@scheduler.test`,
      ...overrides,
      startUtc,
      endUtc,
      durationMin,
    },
  });
}

export function createAttendee(
  prisma: PrismaClient,
  bookingId: string,
  overrides: Partial<Omit<Prisma.AttendeeUncheckedCreateInput, 'bookingId'>> = {},
): Promise<Attendee> {
  const suffix = randomBytes(3).toString('hex');
  return prisma.attendee.create({
    data: {
      bookingId,
      name: `Invitee ${suffix}`,
      email: `invitee-${suffix}@example.test`,
      ...overrides,
    },
  });
}

/** A question placed after the event type's existing ones. */
export async function createQuestion(
  prisma: PrismaClient,
  eventTypeId: string,
  overrides: Partial<Omit<Prisma.QuestionUncheckedCreateInput, 'eventTypeId'>> = {},
): Promise<Question> {
  const last = await prisma.question.aggregate({
    where: { eventTypeId },
    _max: { position: true },
  });
  return prisma.question.create({
    data: {
      eventTypeId,
      type: 'SHORT_TEXT',
      label: 'What should we talk about?',
      position: (last._max.position ?? -1) + 1,
      ...overrides,
    },
  });
}
