import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../../lib/clock';
import { ConflictError } from '../../../lib/errors';
import type { AvailabilityInvalidator } from '../../availability/invalidation';
import type { BookingRecord, BookingRepository } from '../booking.repository';
import type { BookingLinks } from '../confirmation';

/** What every owner action on one booking needs (Phase 10 M3). */
export interface BookingActionDeps {
  bookings: Pick<BookingRepository, 'withHostLock'>;
  /** The owner's booking by public uid; throws 404 for anyone else's. */
  owned: (hostId: string, uid: string) => Promise<BookingRecord>;
  clock: Clock;
  cipher: Pick<TokenCipher, 'encrypt'>;
  links: BookingLinks;
  onAvailabilityChange: AvailabilityInvalidator;
  /** Wakes the outbox relay; the scheduled relay is the safety net. */
  afterCommit?: (() => Promise<void>) | undefined;
}

/** The row locked inside the transaction; gone means someone deleted it meanwhile. */
export function stillThere(current: BookingRecord | null): BookingRecord {
  if (current === null) throw new ConflictError('This booking changed; reload and try again');
  return current;
}

export const notUpcoming = () =>
  new ConflictError('Only upcoming, confirmed bookings can be changed this way');
