import type { Database } from '../../lib/db';

import type { Destination, DestinationResolver } from './ports';

/** The owner's destination calendar and invite setting (a read for every write job). */
export function createDestinationRepository(prisma: Database): DestinationResolver {
  return {
    async resolve(userId): Promise<Destination | null> {
      const [calendar, settings] = await Promise.all([
        prisma.calendar.findFirst({
          where: { userId, isDestination: true },
          select: {
            externalId: true,
            connectionId: true,
            connection: { select: { status: true } },
          },
        }),
        prisma.userCalendarSettings.findUnique({
          where: { userId },
          select: { googleSendsInvites: true },
        }),
      ]);
      if (calendar === null) return null;
      return {
        calendarExternalId: calendar.externalId,
        connectionId: calendar.connectionId,
        connectionStatus: calendar.connection.status,
        googleSendsInvites: settings?.googleSendsInvites ?? false,
      };
    },
  };
}
