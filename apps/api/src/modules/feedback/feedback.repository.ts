import type { BookingTokenPurpose } from '@scheduler/db';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import { ConflictError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

export interface FeedbackTokenRow {
  purpose: BookingTokenPurpose;
  bookingId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  booking: {
    title: string;
    startUtc: Date;
    endUtc: Date;
    inviteeTimeZone: string;
    hostName: string;
    hasFeedback: boolean;
  };
}

export interface FeedbackRepository {
  findToken: (tokenHash: string) => Promise<FeedbackTokenRow | null>;
  /** `duplicate` when the booking already has feedback (one per booking, unique index). */
  save: (
    bookingId: string,
    feedback: { rating: number; comment?: string },
  ) => Promise<'saved' | 'duplicate'>;
}

/** Phase 10 M3: the built-in feedback page's data (the only Prisma caller of this module). */
export function createFeedbackRepository(prisma: Database, logger?: Logger): FeedbackRepository {
  return {
    async findToken(tokenHash) {
      const token = await prisma.bookingToken.findUnique({
        where: { tokenHash },
        select: {
          purpose: true,
          bookingId: true,
          expiresAt: true,
          revokedAt: true,
          booking: {
            select: {
              title: true,
              startUtc: true,
              endUtc: true,
              inviteeTimeZone: true,
              host: { select: { name: true } },
              feedback: { select: { id: true } },
            },
          },
        },
      });
      if (token === null) return null;
      const { booking, ...rest } = token;
      return {
        ...rest,
        booking: {
          title: booking.title,
          startUtc: booking.startUtc,
          endUtc: booking.endUtc,
          inviteeTimeZone: booking.inviteeTimeZone,
          hostName: booking.host.name,
          hasFeedback: booking.feedback !== null,
        },
      };
    },

    async save(bookingId, { rating, comment }) {
      try {
        await prisma.$transaction([
          prisma.bookingFeedback.create({ data: { bookingId, rating, comment: comment ?? null } }),
          prisma.bookingEvent.create({
            data: { bookingId, type: 'FEEDBACK_RECEIVED', actor: 'invitee', detail: { rating } },
          }),
        ]);
        return 'saved';
      } catch (error) {
        const translated = translateDbError(error, logger);
        if (translated instanceof ConflictError) return 'duplicate';
        throw translated;
      }
    },
  };
}
