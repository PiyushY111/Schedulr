import type { ConnectionTokenStore } from '@scheduler/integrations';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { CalendarPatch } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { lockOwner } from '../../lib/db';
import type { Database } from '../../lib/db';
import { defined } from '../../lib/defined';

export interface NewConnection {
  id: string;
  userId: string;
  providerAccountId: string;
  email: string;
  encryptedAccessToken: string;
  /** Omitted on a reconnect where Google sent no new refresh token: the stored one is kept. */
  encryptedRefreshToken: string | undefined;
  accessTokenExpiresAt: Date;
  scopes: string[];
}

const CALENDAR_FIELDS = {
  id: true,
  connectionId: true,
  externalId: true,
  name: true,
  color: true,
  timeZone: true,
  isPrimary: true,
  accessRole: true,
  checkConflicts: true,
  isDestination: true,
  ignoreFree: true,
  ignoreAllDay: true,
  ignoreDeclined: true,
  lastSyncedAt: true,
  syncError: true,
} as const;

const CONNECTION_FIELDS = {
  id: true,
  provider: true,
  providerAccountId: true,
  email: true,
  status: true,
  lastError: true,
  createdAt: true,
  calendars: {
    select: CALENDAR_FIELDS,
    orderBy: [{ isPrimary: 'desc' as const }, { name: 'asc' as const }],
  },
};

export type DestinationOutcome = 'ok' | 'not-found' | 'not-writable' | 'needs-reconnect';

/** Every method is scoped by `userId`: another owner's rows behave as missing. */
export function createIntegrationsRepository(prisma: Database, clock: Clock) {
  const tokenStore: ConnectionTokenStore = {
    async load(connectionId) {
      const row = await prisma.calendarConnection.findUnique({
        where: { id: connectionId },
        select: {
          encryptedAccessToken: true,
          encryptedRefreshToken: true,
          accessTokenExpiresAt: true,
          status: true,
        },
      });
      return row === null
        ? null
        : {
            encryptedAccessToken: row.encryptedAccessToken,
            encryptedRefreshToken: row.encryptedRefreshToken,
            expiresAt: fromDbInstant(row.accessTokenExpiresAt),
            status: row.status,
          };
    },
    async saveTokens(connectionId, { encryptedAccessToken, encryptedRefreshToken, expiresAt }) {
      await prisma.calendarConnection.updateMany({
        where: { id: connectionId },
        data: {
          encryptedAccessToken,
          ...(encryptedRefreshToken === undefined ? {} : { encryptedRefreshToken }),
          accessTokenExpiresAt: toDbInstant(expiresAt),
        },
      });
    },
    async markNeedsReconnect(connectionId, reason) {
      await prisma.calendarConnection.updateMany({
        where: { id: connectionId },
        data: {
          status: 'NEEDS_RECONNECT',
          lastError: reason,
          lastErrorAt: toDbInstant(clock.now()),
        },
      });
    },
  };

  return {
    tokenStore,

    listConnections: (userId: string) =>
      prisma.calendarConnection.findMany({
        where: { userId },
        select: CONNECTION_FIELDS,
        orderBy: { createdAt: 'asc' },
      }),

    findConnectionByAccount: (providerAccountId: string) =>
      prisma.calendarConnection.findMany({
        where: { provider: 'GOOGLE', providerAccountId },
        select: { id: true, userId: true, encryptedRefreshToken: true },
      }),

    findConnection: (userId: string, id: string) =>
      prisma.calendarConnection.findFirst({
        where: { id, userId },
        select: { id: true, encryptedRefreshToken: true, email: true },
      }),

    /** By (user, Google account): a reconnect reuses the row, turns it ACTIVE and clears errors. */
    upsertConnection: (connection: NewConnection) => {
      const tokens = {
        email: connection.email,
        encryptedAccessToken: connection.encryptedAccessToken,
        accessTokenExpiresAt: connection.accessTokenExpiresAt,
        scopes: connection.scopes,
      };
      return prisma.calendarConnection.upsert({
        where: {
          userId_provider_providerAccountId: {
            userId: connection.userId,
            provider: 'GOOGLE',
            providerAccountId: connection.providerAccountId,
          },
        },
        create: {
          ...tokens,
          id: connection.id,
          userId: connection.userId,
          provider: 'GOOGLE',
          providerAccountId: connection.providerAccountId,
          encryptedRefreshToken: connection.encryptedRefreshToken ?? '',
        },
        update: {
          ...tokens,
          ...(connection.encryptedRefreshToken === undefined
            ? {}
            : { encryptedRefreshToken: connection.encryptedRefreshToken }),
          status: 'ACTIVE',
          lastError: null,
          lastErrorAt: null,
        },
        select: { id: true },
      });
    },

    /** Cascades to its calendars and busy blocks (the destination goes with them). */
    async deleteConnection(userId: string, id: string): Promise<boolean> {
      const { count } = await prisma.calendarConnection.deleteMany({ where: { id, userId } });
      return count > 0;
    },

    findCalendar: (userId: string, id: string) =>
      prisma.calendar.findFirst({
        where: { id, userId },
        select: { ...CALENDAR_FIELDS, connection: { select: { status: true } } },
      }),

    updateCalendar: (id: string, patch: CalendarPatch) =>
      prisma.calendar.update({ where: { id }, data: defined(patch), select: CALENDAR_FIELDS }),

    /** One transaction: unset the old destination first (partial unique index), then set the new. */
    setDestination: (userId: string, calendarId: string) =>
      prisma.$transaction(async (tx): Promise<DestinationOutcome> => {
        await lockOwner(tx, userId);
        const calendar = await tx.calendar.findFirst({
          where: { id: calendarId, userId },
          select: { accessRole: true, connection: { select: { status: true } } },
        });
        if (calendar === null) return 'not-found';
        if (calendar.accessRole !== 'writer' && calendar.accessRole !== 'owner')
          return 'not-writable';
        if (calendar.connection.status !== 'ACTIVE') return 'needs-reconnect';
        await tx.calendar.updateMany({
          where: { userId, isDestination: true },
          data: { isDestination: false },
        });
        await tx.calendar.update({ where: { id: calendarId }, data: { isDestination: true } });
        return 'ok';
      }),

    getSettings: async (userId: string) =>
      (await prisma.userCalendarSettings.findUnique({
        where: { userId },
        select: { googleSendsInvites: true },
      })) ?? {
        googleSendsInvites: false,
      },

    saveSettings: (userId: string, googleSendsInvites: boolean) =>
      prisma.userCalendarSettings.upsert({
        where: { userId },
        create: { userId, googleSendsInvites },
        update: { googleSendsInvites },
        select: { googleSendsInvites: true },
      }),

    /** Calendars that block time, on connections that still work. */
    conflictCalendarIds: async (userId: string) =>
      (
        await prisma.calendar.findMany({
          where: { userId, checkConflicts: true, connection: { status: 'ACTIVE' } },
          select: { id: true },
        })
      ).map((row) => row.id),

    /** Google Meet needs an ACTIVE connection holding the destination calendar (M6). */
    meetReady: async (userId: string) =>
      (await prisma.calendar.count({
        where: { userId, isDestination: true, connection: { status: 'ACTIVE' } },
      })) > 0,
  };
}

export type IntegrationsRepository = ReturnType<typeof createIntegrationsRepository>;
