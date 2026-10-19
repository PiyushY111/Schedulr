import type { EpochMs } from '@scheduler/scheduling';
import type { TokenCipher } from '@scheduler/shared/crypto';

import { encryptApprovalTokens } from './approval/request';
import type { BookingTx } from './booking.repository';
import { encryptLinks } from './links';

export interface Announcement {
  bookingId: string;
  hostId: string;
  /** Phase 12: the group join this booking was (null: a one-on-one booking at version 1). */
  joined: { attendeeId: string; version: number; opened: boolean } | null;
  /** The new booking's (or attendee's) raw manage and .ics tokens. */
  links: { manage: string; ics: string };
  /** Phase 12 M2: a request waiting for the owner, with their raw approve/decline tokens. */
  request: { expiresAt: EpochMs; tokens: { approve: string; decline: string } } | null;
}

/**
 * The outbox event a new booking writes in its transaction: a request (M2) is
 * `booking.requested`; otherwise a one-on-one booking or a group session's opener is
 * `booking.created`, and a later joiner `booking.attendee-added`.
 */
export async function announceBooking(
  tx: Pick<BookingTx, 'outbox'>,
  cipher: Pick<TokenCipher, 'encrypt'>,
  { bookingId, hostId, joined, links: raw, request }: Announcement,
): Promise<void> {
  const links = encryptLinks(cipher, bookingId, raw);
  const base = { bookingId, hostId, version: joined?.version ?? 1 };
  if (request !== null) {
    await tx.outbox('booking.requested', {
      ...base,
      ...(joined === null ? {} : { attendeeId: joined.attendeeId }),
      links,
      ...encryptApprovalTokens(cipher, bookingId, request.tokens),
      expiresAt: request.expiresAt,
    });
    return;
  }
  if (joined === null || joined.opened) {
    await tx.outbox('booking.created', { ...base, links });
    return;
  }
  await tx.outbox('booking.attendee-added', { ...base, attendeeId: joined.attendeeId, links });
}
