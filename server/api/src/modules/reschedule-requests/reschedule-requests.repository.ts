import type { BookingTokenPurpose, Prisma } from '@scheduler/db';

import type { Database } from '../../lib/db';

export interface RescheduleRequestRow {
  purpose: BookingTokenPurpose;
  expiresAt: Date;
  revokedAt: Date | null;
  username: string;
  eventSlug: string;
  invitee: { name: string; email: string } | null;
  answers: { questionId: string; value: Prisma.JsonValue }[];
  /** The owner's note (stored as the cancellation reason). */
  message: string | null;
}

export interface RescheduleRequestRepository {
  find(tokenHash: string): Promise<RescheduleRequestRow | null>;
}

/** Phase 10 M3 (D2): what the "pick a new time" link prefills (only Prisma caller here). */
export function createRescheduleRequestRepository(prisma: Database): RescheduleRequestRepository {
  return {
    async find(tokenHash) {
      const token = await prisma.bookingToken.findUnique({
        where: { tokenHash },
        select: {
          purpose: true,
          expiresAt: true,
          revokedAt: true,
          booking: {
            select: {
              cancelReason: true,
              host: { select: { username: true } },
              eventType: { select: { slug: true } },
              attendees: {
                where: { isGuest: false },
                select: { name: true, email: true },
                take: 1,
              },
              answers: { select: { questionId: true, value: true } },
            },
          },
        },
      });
      if (token === null) return null;
      const { booking } = token;
      return {
        purpose: token.purpose,
        expiresAt: token.expiresAt,
        revokedAt: token.revokedAt,
        username: booking.host.username,
        eventSlug: booking.eventType.slug,
        invitee: booking.attendees[0] ?? null,
        answers: booking.answers,
        message: booking.cancelReason,
      };
    },
  };
}
