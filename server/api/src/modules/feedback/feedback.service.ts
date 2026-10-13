import { fromDbInstant, toIsoUtc } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { FeedbackPageView } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, ConflictError, NotFoundError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';

import type { FeedbackRepository, FeedbackTokenRow } from './feedback.repository';

export interface FeedbackServiceDeps {
  repository: FeedbackRepository;
  clock: Clock;
}

const invalid = () => new NotFoundError('This feedback link is not valid');
const expired = () => new AppError(ErrorCode.TOKEN_INVALID, 410, 'This feedback link has expired');
const alreadyReceived = () => new ConflictError('Thanks, we already have your feedback');

/**
 * Phase 10 M3 (D3): the built-in feedback page behind the follow-up email's `/f/:token` link. One
 * submission per booking; the 256-bit token is the only key (hashed, FEEDBACK purpose, 30 days).
 */
export function createFeedbackService({ repository, clock }: FeedbackServiceDeps) {
  async function live(token: string): Promise<FeedbackTokenRow> {
    const row = await repository.findToken(hashToken(token));
    if (row?.purpose !== 'FEEDBACK' || row.revokedAt !== null) throw invalid();
    if (fromDbInstant(row.expiresAt) <= clock.now()) throw expired();
    return row;
  }

  return {
    async view(token: string): Promise<FeedbackPageView> {
      const { booking } = await live(token);
      return {
        status: booking.hasFeedback ? 'submitted' : 'open',
        title: booking.title,
        hostName: booking.hostName,
        startUtc: toIsoUtc(fromDbInstant(booking.startUtc)),
        endUtc: toIsoUtc(fromDbInstant(booking.endUtc)),
        timeZone: booking.inviteeTimeZone,
      };
    },

    async submit(
      token: string,
      { rating, comment }: { rating: number; comment?: string | undefined },
    ): Promise<void> {
      const row = await live(token);
      if (row.booking.hasFeedback) throw alreadyReceived();
      const saved = await repository.save(row.bookingId, {
        rating,
        ...(comment === undefined ? {} : { comment }),
      });
      if (saved === 'duplicate') throw alreadyReceived();
    },
  };
}

export type FeedbackService = ReturnType<typeof createFeedbackService>;
