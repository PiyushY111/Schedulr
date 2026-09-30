import { randomUUID } from 'node:crypto';

import type { BusyBlock, Calendar, CalendarConnection, Prisma, PrismaClient } from '@scheduler/db';

export type ConnectionFixture = Partial<
  Omit<Prisma.CalendarConnectionUncheckedCreateInput, 'userId'>
>;

/**
 * A Google connection with placeholder ciphertexts (tests that decrypt create real ones through
 * the token cipher). The id is generated here, as the app does before encrypting.
 */
export function createCalendarConnection(
  prisma: PrismaClient,
  userId: string,
  overrides: ConnectionFixture = {},
): Promise<CalendarConnection> {
  const id = overrides.id ?? randomUUID();
  return prisma.calendarConnection.create({
    data: {
      id,
      userId,
      provider: 'GOOGLE',
      providerAccountId: `google-${id.slice(0, 8)}`,
      email: `calendar-${id.slice(0, 8)}@example.test`,
      encryptedAccessToken: 'v1.test.access',
      encryptedRefreshToken: 'v1.test.refresh',
      accessTokenExpiresAt: new Date(Date.UTC(2099, 0, 1)),
      scopes: [],
      ...overrides,
    },
  });
}

export type CalendarFixture = Partial<
  Omit<Prisma.CalendarUncheckedCreateInput, 'connectionId' | 'userId'>
>;

/** A calendar of `connection`, with `userId` copied from it (the repository rule). */
export function createCalendar(
  prisma: PrismaClient,
  connection: Pick<CalendarConnection, 'id' | 'userId'>,
  overrides: CalendarFixture = {},
): Promise<Calendar> {
  const suffix = randomUUID().slice(0, 8);
  return prisma.calendar.create({
    data: {
      connectionId: connection.id,
      userId: connection.userId,
      externalId: `cal-${suffix}@group.calendar.google.com`,
      name: `Calendar ${suffix}`,
      timeZone: 'UTC',
      accessRole: 'owner',
      ...overrides,
    },
  });
}

export type BusyBlockFixture = Partial<Omit<Prisma.BusyBlockUncheckedCreateInput, 'calendarId'>> &
  Pick<Prisma.BusyBlockUncheckedCreateInput, 'startUtc' | 'endUtc'>;

export function createBusyBlock(
  prisma: PrismaClient,
  calendarId: string,
  block: BusyBlockFixture,
): Promise<BusyBlock> {
  return prisma.busyBlock.create({
    data: {
      calendarId,
      externalEventId: `event-${randomUUID().slice(0, 8)}`,
      transparency: 'opaque',
      isAllDay: false,
      ...block,
    },
  });
}
