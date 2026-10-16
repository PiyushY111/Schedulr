import { fromDbInstant } from '@scheduler/scheduling';
import type { RescheduleRequestView } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { NotFoundError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';

import type { RescheduleRequestRepository } from './reschedule-requests.repository';

const invalid = () => new NotFoundError('This link is no longer valid. Book a new time instead.');

/**
 * Phase 10 M3 (D2): `GET /public/reschedule-requests/:token`. The booking page uses it to prefill
 * the invitee's details; booking with the token links the new booking to the cancelled one and
 * uses the token up (see the booking transaction).
 */
export function createRescheduleRequestService({
  repository,
  clock,
}: {
  repository: RescheduleRequestRepository;
  clock: Clock;
}) {
  return {
    async view(token: string): Promise<RescheduleRequestView> {
      const row = await repository.find(hashToken(token));
      if (row?.purpose !== 'RESCHEDULE_REQUEST' || row.revokedAt !== null) throw invalid();
      if (fromDbInstant(row.expiresAt) <= clock.now() || row.invitee === null) throw invalid();
      return {
        username: row.username,
        eventSlug: row.eventSlug,
        name: row.invitee.name,
        email: row.invitee.email,
        answers: Object.fromEntries(row.answers.map((answer) => [answer.questionId, answer.value])),
        message: row.message,
      };
    },
  };
}

export type RescheduleRequestService = ReturnType<typeof createRescheduleRequestService>;
