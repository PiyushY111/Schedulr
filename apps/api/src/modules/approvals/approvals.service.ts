import type { ApprovalTarget } from '@scheduler/jobs';
import { fromDbInstant, toIsoUtc } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { BulkApproval, BulkApprovalResult, PublicApprovalView } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import { AppError, NotFoundError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';
import type { AvailabilityInvalidator } from '../availability/invalidation';
import type {
  ApprovalTokenRecord,
  BookingRecord,
  BookingRepository,
  BookingTx,
} from '../bookings/booking.repository';
import type { BookingServiceDeps } from '../bookings/booking.service';
import { encryptLinks, newTokens } from '../bookings/links';

export interface ApprovalServiceDeps {
  bookings: Pick<BookingRepository, 'withHostLock' | 'findApprovalToken' | 'findById'>;
  /** The owner's booking by public uid; throws 404 for anyone else's. */
  owned: (hostId: string, uid: string) => Promise<BookingRecord>;
  cipher: Pick<TokenCipher, 'encrypt'>;
  clock: Clock;
  onAvailabilityChange: AvailabilityInvalidator;
  afterCommit?: (() => Promise<void>) | undefined;
  approvalJobs?: BookingServiceDeps['approvalJobs'];
}

export type ApprovalAction = 'approve' | 'decline';

export const approvalExpired = () =>
  new AppError(ErrorCode.APPROVAL_EXPIRED, 410, 'This request expired before it was answered');

export const linkInvalid = () =>
  new AppError(ErrorCode.LINK_INVALID, 410, 'This link is no longer valid');

export const alreadyDecided = (status?: string) =>
  new AppError(ErrorCode.CONFLICT, 409, 'This request was already decided', {
    ...(status === undefined ? {} : { details: { status } }),
  });

type Outcome = 'done' | 'decided' | 'expired' | 'missing';

/** What the confirm page shows; a request that is no longer PENDING says how it ended. */
function publicStatusOf(status: string): PublicApprovalView['status'] {
  switch (status) {
    case 'PENDING':
    case 'CONFIRMED':
    case 'DECLINED':
    case 'EXPIRED':
      return status;
    default:
      return 'CANCELLED';
  }
}

/**
 * Phase 12 M2: approve or decline a request — from the owner's app, a bulk action, or the
 * one-click link in the owner's email. Every path runs the same transaction under the host lock:
 * a request past its expiry is expired instead (410), an already decided one is a 409; an approval
 * gives the invitee fresh links and writes the confirmation side effects (`booking.created`, or
 * `booking.attendee-added` for a group attendee).
 */
export function createApprovalService(deps: ApprovalServiceDeps) {
  const { bookings, clock } = deps;

  async function approveIn(tx: BookingTx, target: ApprovalTarget, now: number): Promise<Outcome> {
    const decided = await tx.decideRequest(target, 'CONFIRMED', { now, by: 'owner' });
    if (decided === null) return 'decided';
    const tokens = newTokens(fromDbInstant(decided.end));
    await tx.revokeOwnTokens(target, ['MANAGE', 'ICS'], now);
    await tx.addOwnTokens(target, tokens.rows);
    const links = encryptLinks(deps.cipher, decided.bookingId, tokens.raw);
    const base = { bookingId: decided.bookingId, hostId: decided.hostId, version: decided.version };
    await (decided.attendeeId === null
      ? tx.outbox('booking.created', { ...base, links })
      : tx.outbox('booking.attendee-added', { ...base, attendeeId: decided.attendeeId, links }));
    return 'done';
  }

  async function decide(
    hostId: string,
    target: ApprovalTarget,
    action: ApprovalAction,
    reason: string | null,
  ): Promise<void> {
    const now = clock.now();
    const outcome = await bookings.withHostLock(hostId, async (tx): Promise<Outcome> => {
      const state = await tx.requestState(target);
      if (state === null) return 'missing';
      if (state.status !== 'PENDING') return 'decided';
      if (state.expiresAt !== null && state.expiresAt <= now) {
        await tx.decideRequest(target, 'EXPIRED', { now, by: 'system' });
        return 'expired';
      }
      if (action === 'approve') return approveIn(tx, target, now);
      const declined = await tx.decideRequest(target, 'DECLINED', { now, by: 'owner', reason });
      return declined === null ? 'decided' : 'done';
    });
    if (outcome === 'missing') throw new NotFoundError('Booking not found');
    if (outcome === 'decided') throw alreadyDecided();
    await deps.approvalJobs?.cancel(target);
    // Phase 13 M2: a collective request held every host's time; all of them see the change.
    const record = await bookings.findById(target.bookingId);
    for (const userId of new Set([hostId, ...(record?.hostIds ?? [])])) {
      await deps.onAvailabilityChange(userId);
    }
    await deps.afterCommit?.();
    if (outcome === 'expired') throw approvalExpired();
  }

  /** The owner's request by uid (and, for a group session, one of its attendees). */
  async function ownedTarget(
    hostId: string,
    uid: string,
    attendeeId: string | undefined,
  ): Promise<ApprovalTarget> {
    const booking = await deps.owned(hostId, uid);
    if (booking.seatLimit === null) {
      if (attendeeId !== undefined) throw new NotFoundError('Booking not found');
      return { bookingId: booking.id };
    }
    if (attendeeId === undefined || !booking.attendees.some((a) => a.id === attendeeId))
      throw new NotFoundError('Booking not found');
    return { bookingId: booking.id, attendeeId };
  }

  async function tokenRecord(token: string): Promise<ApprovalTokenRecord> {
    const record = await bookings.findApprovalToken(hashToken(token));
    if (record === null) throw linkInvalid();
    return record;
  }

  return {
    /** `POST /bookings/:uid[/attendees/:attendeeId]/approve|decline` (owner session). */
    async decideOwned(
      hostId: string,
      { uid, attendeeId }: { uid: string; attendeeId?: string | undefined },
      action: ApprovalAction,
      reason: string | null = null,
    ): Promise<void> {
      await decide(hostId, await ownedTarget(hostId, uid, attendeeId), action, reason);
    },

    /** `POST /bookings/approvals`: each item in its own transaction; one result per item. */
    async bulk(hostId: string, { action, items, reason }: BulkApproval) {
      const results: BulkApprovalResult[] = [];
      for (const item of items) {
        const id = {
          uid: item.uid,
          ...(item.attendeeId === undefined ? {} : { attendeeId: item.attendeeId }),
        };
        try {
          await decide(
            hostId,
            await ownedTarget(hostId, item.uid, item.attendeeId),
            action,
            reason ?? null,
          );
          results.push({ ...id, ok: true });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          results.push({ ...id, ok: false, code: error.code });
        }
      }
      return results;
    },

    /** `GET /public/approvals/:token`: what the link would do. Never changes anything. */
    async view(token: string): Promise<PublicApprovalView> {
      const record = await tokenRecord(token);
      return {
        action: record.action,
        status: publicStatusOf(record.status),
        title: record.title,
        inviteeName: record.inviteeName,
        startUtc: toIsoUtc(record.start),
        endUtc: toIsoUtc(record.end),
        timeZone: record.hostTimeZone,
        expiresAt: toIsoUtc(record.expiresAt ?? record.tokenExpiresAt),
      };
    },

    /**
     * `POST /public/approvals/:token`: the link's action, once. Both of a request's links are
     * spent with its decision; a spent link of a decided request says so (409), an unknown one is
     * 410 LINK_INVALID, and an expired request 410 APPROVAL_EXPIRED.
     */
    async act(token: string, reason: string | null): Promise<PublicApprovalView> {
      const record = await tokenRecord(token);
      if (record.status !== 'PENDING') throw alreadyDecided(publicStatusOf(record.status));
      if (record.spent) throw linkInvalid();
      const target: ApprovalTarget = {
        bookingId: record.bookingId,
        ...(record.attendeeId === null ? {} : { attendeeId: record.attendeeId }),
      };
      await decide(
        record.hostId,
        target,
        record.action,
        record.action === 'decline' ? reason : null,
      );
      return this.view(token);
    },
  };
}

export type ApprovalService = ReturnType<typeof createApprovalService>;
