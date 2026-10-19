import { decideRequest } from '@scheduler/db';
import type {
  BookingEventType as HistoryType,
  BookingTokenPurpose,
  DecidedRequest,
  EventKind,
  Prisma,
  RequestOutcome,
  RequestTarget,
} from '@scheduler/db';
import type { BookingEventPayload, BookingEventType } from '@scheduler/jobs';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { eventLocationsSchema } from '@scheduler/shared';
import type { Location } from '@scheduler/shared';

import { lockHost } from '../../lib/db';
import type { Database } from '../../lib/db';
import type { Logger } from '../../lib/logger';
import { createSlotsRepository } from '../availability/repository';
import type { SlotsRepository } from '../availability/repository';
import { createDurableHoldStore } from '../holds/durable.repository';
import type { DurableHoldStore } from '../holds/durable.repository';
import { createWaitlistTx } from '../waitlist/waitlist.repository';
import type { WaitlistTx } from '../waitlist/waitlist.repository';

import { translateBookingWriteError } from './booking-db-errors';
import { createBookingHostsRepository } from './booking-hosts.repository';
import { createGroupTx } from './group/group.repository';
import type { GroupTx } from './group/group.repository';
import { snapshotOf } from './location-snapshot';
import type { LocationSnapshot } from './location-snapshot';
import { createSeriesTx, touchSeries } from './recurring/series.repository';
import type { SeriesTx } from './recurring/series.repository';
import type { RoundRobinTx } from './round-robin/round-robin.repository';
import { createRoundRobinTx } from './round-robin/round-robin.repository';
import type { NewTokenRow } from './token-rows';

export { locationSnapshotSchema, snapshotOf } from './location-snapshot';
export type { LocationSnapshot } from './location-snapshot';

/** What the booking page books: display fields the slot engine doesn't need. */
export interface BookableEvent {
  id: string;
  ownerId: string;
  title: string;
  locations: Location[];
  redirectUrl: string | null;
  hostName: string;
}

export interface StoredConfirmation {
  id: string;
  uid: string;
  requestHash: string | null;
  start: EpochMs;
  end: EpochMs;
  inviteeTimeZone: string;
  title: string;
  location: LocationSnapshot;
  redirectUrl: string | null;
  hostName: string;
  /** Phase 12 M2: PENDING while the request waits (the booking's, or a group joiner's own). */
  status: 'CONFIRMED' | 'PENDING';
  /** Phase 13 M5: the series' dates as booked (null: a single booking). */
  series: { freq: 'WEEKLY' | 'BIWEEKLY'; occurrences: { start: EpochMs; end: EpochMs }[] } | null;
}

export type { NewTokenRow } from './token-rows';

export interface NewBooking {
  uid: string;
  eventTypeId: string;
  /** The organizer (a trigger writes their booking_hosts row). */
  hostId: string;
  /**
   * Phase 13 M2: the other hosts of a collective booking; a HOST row each, in the same
   * transaction (any of them busy → 23P01 → SLOT_TAKEN, the whole booking rolls back).
   */
  coHostIds?: readonly string[];
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
  inviteeTimeZone: string;
  title: string;
  location: LocationSnapshot;
  /** Null for a series' later dates (the series' key is on its first). */
  idempotencyKey: string | null;
  requestHash: string | null;
  invitee: { name: string; email: string; timeZone: string };
  guests: string[];
  answers: { questionId: string; value: Prisma.InputJsonValue; labelSnapshot: string }[];
  tokens: NewTokenRow[];
  /** Phase 12 M2: a request waiting for the owner until this instant (status PENDING). */
  approvalExpiresAt?: EpochMs | null;
  /** Phase 10 M3 (D2): booked through the owner's "please pick a new time" link. */
  rescheduleRequestedFromId?: string | null;
  /** Phase 11 M2: booked through this single-use link (history; the link points back). */
  singleUseLinkId?: string | null;
  /** Phase 11 M5: a finalized poll's booking (history; the poll points back). */
  pollId?: string | null;
  /** Phase 11 M6: booked through a shared-availability snippet link (the snippet points back). */
  shareSnippetId?: string | null;
  /** Phase 11 M5: guests' names by email (poll voters); default: the email's local part. */
  guestNames?: Readonly<Record<string, string>>;
  /** Who made it, for the history (default: the invitee). */
  actor?: 'owner' | 'invitee';
  /**
   * Phase 13 M5: a date of a series (`index`), or a detached one (index null, its original
   * start as `recurrenceId`).
   */
  series?: { id: string; index: number | null; recurrenceId?: EpochMs | null };
  /** Set for a reschedule: the new row continues the old one's chain (same UID and event). */
  chain?: {
    rescheduledFromId: string;
    icsUid: string;
    icsSequence: number;
    version: number;
    rescheduleCount: number;
    externalEventId: string | null;
    meetingUrl: string | null;
  };
}

export interface BookingTx {
  /** Slot inputs read on this transaction's connection (the recheck never touches the pool). */
  slots: SlotsRepository;
  /** Phase 12: group sessions and their attendees. */
  group: GroupTx;
  /** Phase 13 M3: round-robin assignment (locks, fairness counts, reassignment). */
  roundRobin: RoundRobinTx;
  /** Phase 13 M5: recurring series. */
  series: SeriesTx;
  /** Phase 13 M6: waitlist offers (claimed by a booking; group seats they hold). */
  waitlist: WaitlistTx;
  /**
   * Phase 13 M4: records the booking on the routing submission whose token hash this is —
   * only an unlinked one of this event's owner, sent to this event, within `since`.
   */
  linkRoutingSubmission(link: {
    tokenHash: string;
    bookingId: string;
    eventTypeId: string;
    ownerId: string;
    since: EpochMs;
  }): Promise<boolean>;
  /** Phase 12 M2: the one conditional transition of a request (see `decideRequest`). */
  decideRequest(
    target: RequestTarget,
    outcome: RequestOutcome,
    options: { now: EpochMs; by: 'owner' | 'system'; reason?: string | null },
  ): Promise<DecidedRequest | null>;
  /** Phase 12 M2: a request's state and expiry, read under the host lock. */
  requestState(
    target: RequestTarget,
  ): Promise<{ status: string; expiresAt: EpochMs | null } | null>;
  /** Phase 12 M2: revokes a booking's (or one attendee's) live tokens of these purposes. */
  revokeOwnTokens(
    target: RequestTarget,
    purposes: readonly ('MANAGE' | 'ICS')[],
    now: EpochMs,
  ): Promise<void>;
  /** Phase 12 M2: adds tokens for a booking (or one attendee). */
  addOwnTokens(target: RequestTarget, tokens: readonly NewTokenRow[]): Promise<void>;
  /** Phase 11 M1: durable holds, read and consumed under the same lock. */
  holds: Pick<DurableHoldStore, 'findActive' | 'release' | 'releaseBySource'>;
  /** Phase 11 M5: locks a poll's row until commit (`FOR UPDATE`); null when unknown. */
  lockPoll(
    pollId: string,
  ): Promise<{ status: 'OPEN' | 'CLOSED' | 'FINALIZED' | 'CANCELLED' } | null>;
  /** Phase 11 M5: the poll is FINALIZED with this option and booking. */
  finalizePoll(
    pollId: string,
    change: { optionId: string; bookingId: string; now: EpochMs },
  ): Promise<void>;
  /** Inserts the booking with everything it owns; overlaps surface as `SlotTakenError`. */
  insert(booking: NewBooking): Promise<{ id: string }>;
  /** Locks the row until commit (`FOR UPDATE`): concurrent changes of one booking serialise. */
  lockBooking(bookingId: string): Promise<BookingRecord | null>;
  /** The old row of a reschedule: it stops blocking time inside this transaction. */
  supersede(bookingId: string): Promise<void>;
  revokeTokens(
    bookingId: string,
    purposes: readonly ('MANAGE' | 'ICS')[],
    now: EpochMs,
  ): Promise<void>;
  cancel(
    bookingId: string,
    change: { reason: string | null; by: 'owner' | 'invitee'; now: EpochMs },
  ): Promise<void>;
  outbox<T extends BookingEventType>(type: T, payload: BookingEventPayload<T>): Promise<void>;
  /** Phase 10 M3: a link token for this booking (only the hash is stored). */
  addToken(
    bookingId: string,
    token: { purpose: BookingTokenPurpose; tokenHash: string; expiresAt: EpochMs },
  ): Promise<void>;
  /** Phase 10 M3: one entry in the booking's history. */
  addHistory(
    bookingId: string,
    type: HistoryType,
    actor: 'owner' | 'invitee' | 'system',
    detail?: Prisma.InputJsonValue,
  ): Promise<void>;
  /** Phase 10 M3: a new place, same time; bumps SEQUENCE and version (calendar update). */
  changeLocation(
    bookingId: string,
    location: LocationSnapshot,
    meetingUrl: string | null,
  ): Promise<void>;
  /** Phase 10 M3: false when the attendee is not one of this booking's. */
  setNoShow(bookingId: string, attendeeId: string, noShow: boolean): Promise<boolean>;
  /**
   * Phase 10 M3 (D2): uses up a live RESCHEDULE_REQUEST token for this event type and returns the
   * cancelled booking it came from; null for an unknown, used, expired or other event's token.
   */
  consumeRescheduleRequest(
    tokenHash: string,
    eventTypeId: string,
    now: EpochMs,
  ): Promise<string | null>;
  /**
   * Phase 11 M2: marks the link used by `bookingId` if it is still usable (unused, unrevoked,
   * unexpired at `now`): the one atomic step that makes a link book once. False when it was not.
   */
  consumeLink(linkId: string, bookingId: string, now: EpochMs): Promise<boolean>;
  /** Phase 11 M2: the link's timestamps, read after a failed consume to name the 410. */
  linkTimestamps(linkId: string): Promise<{
    usedAt: EpochMs | null;
    revokedAt: EpochMs | null;
    expiresAt: EpochMs | null;
  } | null>;
  /**
   * Phase 11 M6: records `bookingId` on the snippet if it can still book (unbooked, unrevoked,
   * unexpired at `now`): the one atomic step that makes a snippet book once (D9).
   */
  consumeSnippet(snippetId: string, bookingId: string, now: EpochMs): Promise<boolean>;
  /** Phase 11 M6: the snippet's state fields, read after a failed consume to name the 410. */
  snippetTimestamps(snippetId: string): Promise<{
    bookingId: string | null;
    revokedAt: EpochMs | null;
    expiresAt: EpochMs;
  } | null>;
  /** Phase 10 M3: how many history entries of `type` (with `detail.audience`) exist. */
  countHistory(bookingId: string, type: HistoryType, audience?: string): Promise<number>;
}

const confirmationSelect = {
  id: true,
  uid: true,
  requestHash: true,
  startUtc: true,
  endUtc: true,
  inviteeTimeZone: true,
  title: true,
  location: true,
  status: true,
  host: { select: { name: true } },
  eventType: { select: { settings: { select: { redirectUrl: true } } } },
  series: {
    select: {
      freq: true,
      bookings: {
        where: { occurrenceIndex: { not: null } },
        orderBy: { occurrenceIndex: 'asc' },
        select: { startUtc: true, endUtc: true },
      },
    },
  },
} as const;

type ConfirmationRow = Prisma.BookingGetPayload<{ select: typeof confirmationSelect }>;

const toConfirmation = (row: ConfirmationRow): StoredConfirmation => ({
  id: row.id,
  uid: row.uid,
  requestHash: row.requestHash,
  start: fromDbInstant(row.startUtc),
  end: fromDbInstant(row.endUtc),
  inviteeTimeZone: row.inviteeTimeZone,
  title: row.title,
  location: snapshotOf(row.location),
  redirectUrl: row.eventType.settings?.redirectUrl ?? null,
  hostName: row.host.name,
  status: row.status === 'PENDING' ? 'PENDING' : 'CONFIRMED',
  series:
    row.series === null
      ? null
      : {
          freq: row.series.freq,
          occurrences: row.series.bookings.map((booking) => ({
            start: fromDbInstant(booking.startUtc),
            end: fromDbInstant(booking.endUtc),
          })),
        },
});

/** A booking with what the invitee pages, .ics files and emails need. */
export interface BookingRecord {
  id: string;
  uid: string;
  icsUid: string;
  icsSequence: number;
  version: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  start: EpochMs;
  end: EpochMs;
  durationMin: number;
  title: string;
  eventTypeId: string;
  /** The organizer. */
  hostId: string;
  /** Phase 13 M2: every host, the organizer included (their cached slots change with it). */
  hostIds: string[];
  /** Phase 13 M3: round-robin bookings can be reassigned. */
  eventKind: EventKind;
  hostName: string;
  /** For the invitee's reschedule page (slots of the same event). */
  username: string;
  eventSlug: string;
  inviteeTimeZone: string;
  location: LocationSnapshot;
  meetingUrl: string | null;
  externalEventId: string | null;
  rescheduleCount: number;
  rescheduledFromId: string | null;
  /** Phase 11 M2: the single-use link it was booked through (its dates still apply on reschedule). */
  singleUseLinkId: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  cancelledAt: EpochMs | null;
  /** Phase 12: set on a group session (its snapshot limit); null for any other booking. */
  seatLimit: number | null;
  seatsTaken: number;
  /** Every attendee, cancelled ones too (Phase 12: check `status`). */
  attendees: {
    id: string;
    name: string;
    email: string;
    isGuest: boolean;
    timeZone: string | null;
    noShow: boolean;
    status: 'CONFIRMED' | 'PENDING' | 'CANCELLED' | 'DECLINED' | 'EXPIRED';
    rescheduleCount: number;
    /** Phase 12 M2: a PENDING attendee's request expiry. */
    approvalExpiresAt?: EpochMs | null;
  }[];
  /** Phase 12 M2: a PENDING booking's request expiry. */
  approvalExpiresAt?: EpochMs | null;
  /** Phase 13 M5: the series it belongs to; `occurrenceIndex` null for a detached date. */
  seriesId: string | null;
  occurrenceIndex: number | null;
  /** Phase 13 M5: a detached date's original start. */
  recurrenceId: EpochMs | null;
  /** `attendeeId`: Phase 12, whose answer in a group session (null otherwise). */
  answers: {
    questionId: string;
    value: Prisma.JsonValue;
    labelSnapshot: string;
    attendeeId: string | null;
  }[];
}

/** Phase 12 M2: an approve/decline link and the request (booking or group attendee) it decides. */
export interface ApprovalTokenRecord {
  action: 'approve' | 'decline';
  /** Used (or the request was decided some other way). */
  spent: boolean;
  tokenExpiresAt: EpochMs;
  bookingId: string;
  attendeeId: string | null;
  uid: string;
  hostId: string;
  title: string;
  /** The request's status (the attendee's, for a group request). */
  status: string;
  inviteeName: string;
  start: EpochMs;
  end: EpochMs;
  hostTimeZone: string;
  expiresAt: EpochMs | null;
}

/** A booking reached through a link token: `attendeeId` is set for a group attendee's own link. */
export type TokenRecord = BookingRecord & { attendeeId: string | null };

/**
 * Phase 12: a group session as one attendee sees it — only them, their answers, their zone and
 * reschedule count, and their own status (a cancelled seat reads as a cancelled booking).
 */
export function forAttendee(record: BookingRecord, attendeeId: string): BookingRecord | null {
  const attendee = record.attendees.find((candidate) => candidate.id === attendeeId);
  if (attendee === undefined) return null;
  return {
    ...record,
    // A confirmed seat follows the session; any other is the attendee's own state (M2: PENDING).
    status: attendee.status === 'CONFIRMED' ? record.status : attendee.status,
    inviteeTimeZone: attendee.timeZone ?? record.inviteeTimeZone,
    rescheduleCount: attendee.rescheduleCount,
    attendees: [attendee],
    answers: record.answers.filter((answer) => answer.attendeeId === attendeeId),
  };
}

export const recordSelect = {
  id: true,
  uid: true,
  icsUid: true,
  icsSequence: true,
  version: true,
  status: true,
  startUtc: true,
  endUtc: true,
  durationMin: true,
  title: true,
  eventTypeId: true,
  hostId: true,
  inviteeTimeZone: true,
  location: true,
  meetingUrl: true,
  externalEventId: true,
  rescheduleCount: true,
  rescheduledFromId: true,
  singleUseLinkId: true,
  cancelReason: true,
  cancelledBy: true,
  cancelledAt: true,
  seatLimit: true,
  seatsTaken: true,
  approvalExpiresAt: true,
  seriesId: true,
  occurrenceIndex: true,
  recurrenceIdUtc: true,
  host: { select: { name: true } },
  // The public page is the event owner's (a collective booking's organizer may be a co-host).
  eventType: { select: { slug: true, kind: true, owner: { select: { username: true } } } },
  hosts: { select: { userId: true } },
  attendees: {
    select: {
      id: true,
      name: true,
      email: true,
      isGuest: true,
      timeZone: true,
      noShow: true,
      status: true,
      rescheduleCount: true,
      approvalExpiresAt: true,
    },
    orderBy: [{ isGuest: 'asc' }, { createdAt: 'asc' }],
  },
  answers: { select: { questionId: true, value: true, labelSnapshot: true, attendeeId: true } },
} as const satisfies Prisma.BookingSelect;

export type RecordRow = Prisma.BookingGetPayload<{ select: typeof recordSelect }>;

const instantOrNull = (value: Date | null) => (value === null ? null : fromDbInstant(value));

export const toRecord = (row: RecordRow): BookingRecord => ({
  id: row.id,
  uid: row.uid,
  icsUid: row.icsUid,
  icsSequence: row.icsSequence,
  version: row.version,
  status: row.status,
  start: fromDbInstant(row.startUtc),
  end: fromDbInstant(row.endUtc),
  durationMin: row.durationMin,
  title: row.title,
  eventTypeId: row.eventTypeId,
  hostId: row.hostId,
  hostIds: row.hosts.map((host) => host.userId),
  eventKind: row.eventType.kind,
  hostName: row.host.name,
  username: row.eventType.owner.username,
  eventSlug: row.eventType.slug,
  inviteeTimeZone: row.inviteeTimeZone,
  location: snapshotOf(row.location),
  meetingUrl: row.meetingUrl,
  externalEventId: row.externalEventId,
  rescheduleCount: row.rescheduleCount,
  rescheduledFromId: row.rescheduledFromId,
  singleUseLinkId: row.singleUseLinkId,
  cancelReason: row.cancelReason,
  cancelledBy: row.cancelledBy,
  cancelledAt: row.cancelledAt === null ? null : fromDbInstant(row.cancelledAt),
  seatLimit: row.seatLimit,
  seatsTaken: row.seatsTaken,
  approvalExpiresAt: instantOrNull(row.approvalExpiresAt),
  seriesId: row.seriesId,
  occurrenceIndex: row.occurrenceIndex,
  recurrenceId: instantOrNull(row.recurrenceIdUtc),
  attendees: row.attendees.map(({ approvalExpiresAt, ...attendee }) => ({
    ...attendee,
    approvalExpiresAt: instantOrNull(approvalExpiresAt),
  })),
  answers: row.answers,
});

/** The only Prisma caller for bookings. */
export function createBookingRepository(prisma: Database, logger?: Logger) {
  return {
    async findBookableEvent(ownerId: string, eventTypeId: string): Promise<BookableEvent | null> {
      const row = await prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, deletedAt: null },
        select: {
          id: true,
          ownerId: true,
          title: true,
          locations: true,
          owner: { select: { name: true } },
          settings: { select: { redirectUrl: true } },
        },
      });
      if (row === null) return null;
      return {
        id: row.id,
        ownerId: row.ownerId,
        title: row.title,
        locations: eventLocationsSchema.safeParse(row.locations).data ?? [],
        redirectUrl: row.settings?.redirectUrl ?? null,
        hostName: row.owner.name,
      };
    },

    async findById(bookingId: string): Promise<BookingRecord | null> {
      const row = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: recordSelect,
      });
      return row === null ? null : toRecord(row);
    },

    /**
     * The booking a live (not revoked, not expired) token of `purpose` belongs to, and (Phase 12)
     * the group attendee whose own link it is.
     */
    async findByToken(
      tokenHash: string,
      purpose: 'MANAGE' | 'ICS',
      now: EpochMs,
    ): Promise<TokenRecord | null> {
      const token = await prisma.bookingToken.findUnique({
        where: { tokenHash },
        select: {
          purpose: true,
          revokedAt: true,
          expiresAt: true,
          attendeeId: true,
          booking: { select: recordSelect },
        },
      });
      if (token?.purpose !== purpose || token.revokedAt !== null) return null;
      if (fromDbInstant(token.expiresAt) <= now) return null;
      return { ...toRecord(token.booking), attendeeId: token.attendeeId };
    },

    /**
     * Phase 12 M2: an approve/decline link token and the request it decides (spent or not: the
     * confirm page says what happened). Null for an unknown token or any other purpose.
     */
    async findApprovalToken(tokenHash: string): Promise<ApprovalTokenRecord | null> {
      const token = await prisma.bookingToken.findUnique({
        where: { tokenHash },
        select: {
          purpose: true,
          revokedAt: true,
          expiresAt: true,
          attendee: { select: { id: true, name: true, status: true, approvalExpiresAt: true } },
          booking: {
            select: {
              id: true,
              uid: true,
              hostId: true,
              title: true,
              status: true,
              startUtc: true,
              endUtc: true,
              approvalExpiresAt: true,
              host: { select: { timeZone: true } },
              attendees: {
                where: { isGuest: false },
                select: { name: true },
                orderBy: { createdAt: 'asc' },
                take: 1,
              },
            },
          },
        },
      });
      if (token === null || (token.purpose !== 'APPROVE' && token.purpose !== 'DECLINE'))
        return null;
      const { booking, attendee } = token;
      const expiresAt = attendee?.approvalExpiresAt ?? booking.approvalExpiresAt;
      return {
        action: token.purpose === 'APPROVE' ? 'approve' : 'decline',
        spent: token.revokedAt !== null,
        tokenExpiresAt: fromDbInstant(token.expiresAt),
        bookingId: booking.id,
        attendeeId: attendee?.id ?? null,
        uid: booking.uid,
        hostId: booking.hostId,
        title: booking.title,
        status: attendee?.status ?? booking.status,
        inviteeName: attendee?.name ?? booking.attendees[0]?.name ?? '',
        start: fromDbInstant(booking.startUtc),
        end: fromDbInstant(booking.endUtc),
        hostTimeZone: booking.host.timeZone,
        expiresAt: expiresAt === null ? null : fromDbInstant(expiresAt),
      };
    },

    /** Phase 12: the session a group attendee is (or was last) in. */
    async findAttendeeBooking(attendeeId: string): Promise<BookingRecord | null> {
      const row = await prisma.attendee.findUnique({
        where: { id: attendeeId },
        select: { booking: { select: recordSelect } },
      });
      return row === null ? null : toRecord(row.booking);
    },

    /** The confirmation fields of a booking by id (Phase 12: after an attendee's move). */
    async findConfirmationById(bookingId: string): Promise<StoredConfirmation | null> {
      const row = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: confirmationSelect,
      });
      return row === null ? null : toConfirmation(row);
    },

    /**
     * The booking a request made with `key` produced. Phase 12: a group joiner's key is on their
     * attendee row (the session has none); the confirmation then carries their hash and zone.
     */
    async findByIdempotencyKey(key: string): Promise<StoredConfirmation | null> {
      const row = await prisma.booking.findUnique({
        where: { idempotencyKey: key },
        select: confirmationSelect,
      });
      if (row !== null) return toConfirmation(row);
      const attendee = await prisma.attendee.findUnique({
        where: { idempotencyKey: key },
        select: {
          requestHash: true,
          timeZone: true,
          status: true,
          booking: { select: confirmationSelect },
        },
      });
      if (attendee === null) return null;
      return {
        ...toConfirmation(attendee.booking),
        requestHash: attendee.requestHash,
        inviteeTimeZone: attendee.timeZone ?? attendee.booking.inviteeTimeZone,
        status: attendee.status === 'PENDING' ? 'PENDING' : 'CONFIRMED',
      };
    },

    /**
     * Runs `work` in one transaction holding the host's advisory lock
     * (`pg_advisory_xact_lock(hashtext('booking:' || hostId))`), the single serialisation point
     * for bookings, reschedules and (Phase 11) durable holds. Released at commit or rollback.
     * Phase 9: the owner-wide count rules (max per day/week, hours per day) are re-checked under
     * this same per-owner lock, so no separate `owner-rules` lock is needed.
     */
    async withHostLock<T>(
      hostIds: string | readonly string[],
      work: (tx: BookingTx) => Promise<T>,
      /** Phase 13 M5: a series checks up to 24 dates in one transaction. */
      { timeoutMs = TX_TIMEOUT_MS }: { timeoutMs?: number } = {},
    ): Promise<T> {
      // Phase 13 M2: a collective booking holds every host's lock, always in the same (sorted)
      // order, so two bookings sharing hosts can never deadlock.
      const ids = [...new Set(typeof hostIds === 'string' ? [hostIds] : hostIds)].sort();
      try {
        return await prisma.$transaction(
          async (tx) => {
            for (const id of ids) await lockHost(tx, id);
            return work(bookingTx(tx));
          },
          { timeout: timeoutMs },
        );
      } catch (error) {
        throw translateBookingWriteError(error, logger);
      }
    },
  };
}

const TX_TIMEOUT_MS = 10_000;

function bookingTx(tx: Prisma.TransactionClient): BookingTx {
  return {
    slots: createSlotsRepository(tx),
    holds: createDurableHoldStore(tx),
    group: createGroupTx(tx),
    roundRobin: createRoundRobinTx(tx),
    series: createSeriesTx(tx),
    waitlist: createWaitlistTx(tx),
    async linkRoutingSubmission({ tokenHash, bookingId, eventTypeId, ownerId, since }) {
      const { count } = await tx.routingSubmission.updateMany({
        where: {
          tokenHash,
          bookingId: null,
          targetEventTypeId: eventTypeId,
          createdAt: { gte: toDbInstant(since) },
          form: { ownerId },
        },
        data: { bookingId },
      });
      return count > 0;
    },
    decideRequest: (target, outcome, { now, by, reason }) =>
      decideRequest(tx, target, outcome, { now: toDbInstant(now), by, reason }),
    async requestState({ bookingId, attendeeId }) {
      const row =
        attendeeId === undefined
          ? await tx.booking.findUnique({
              where: { id: bookingId },
              select: { status: true, approvalExpiresAt: true },
            })
          : await tx.attendee.findFirst({
              where: { id: attendeeId, bookingId },
              select: { status: true, approvalExpiresAt: true },
            });
      if (row === null) return null;
      const at = row.approvalExpiresAt;
      return { status: row.status, expiresAt: at === null ? null : fromDbInstant(at) };
    },
    async revokeOwnTokens({ bookingId, attendeeId }, purposes, now) {
      await tx.bookingToken.updateMany({
        where: {
          bookingId,
          attendeeId: attendeeId ?? null,
          purpose: { in: [...purposes] },
          revokedAt: null,
        },
        data: { revokedAt: toDbInstant(now) },
      });
    },
    async addOwnTokens({ bookingId, attendeeId }, tokens) {
      await tx.bookingToken.createMany({
        data: tokens.map((token) => ({
          ...token,
          bookingId,
          attendeeId: attendeeId ?? null,
          expiresAt: toDbInstant(token.expiresAt),
        })),
      });
    },
    async insert(booking) {
      const created = await tx.booking.create({
        data: {
          uid: booking.uid,
          eventTypeId: booking.eventTypeId,
          hostId: booking.hostId,
          startUtc: toDbInstant(booking.start),
          endUtc: toDbInstant(booking.end),
          durationMin: booking.durationMin,
          inviteeTimeZone: booking.inviteeTimeZone,
          title: booking.title,
          location: booking.location as unknown as Prisma.InputJsonValue,
          ...(booking.approvalExpiresAt === undefined || booking.approvalExpiresAt === null
            ? {}
            : { status: 'PENDING', approvalExpiresAt: toDbInstant(booking.approvalExpiresAt) }),
          icsUid: booking.chain?.icsUid ?? booking.uid,
          icsSequence: booking.chain?.icsSequence ?? 0,
          version: booking.chain?.version ?? 1,
          rescheduleCount: booking.chain?.rescheduleCount ?? 0,
          rescheduledFromId: booking.chain?.rescheduledFromId ?? null,
          externalEventId: booking.chain?.externalEventId ?? null,
          meetingUrl: booking.chain?.meetingUrl ?? null,
          rescheduleRequestedFromId: booking.rescheduleRequestedFromId ?? null,
          singleUseLinkId: booking.singleUseLinkId ?? null,
          pollId: booking.pollId ?? null,
          shareSnippetId: booking.shareSnippetId ?? null,
          seriesId: booking.series?.id ?? null,
          occurrenceIndex: booking.series?.index ?? null,
          recurrenceIdUtc:
            booking.series?.recurrenceId === undefined || booking.series.recurrenceId === null
              ? null
              : toDbInstant(booking.series.recurrenceId),
          idempotencyKey: booking.idempotencyKey,
          requestHash: booking.requestHash,
          attendees: {
            create: [
              {
                name: booking.invitee.name,
                email: booking.invitee.email,
                timeZone: booking.invitee.timeZone,
              },
              ...booking.guests.map((email) => ({
                name: booking.guestNames?.[email] ?? email.split('@')[0] ?? email,
                email,
                isGuest: true,
              })),
            ],
          },
          answers: { create: booking.answers },
          tokens: {
            create: booking.tokens.map((token) => ({
              ...token,
              expiresAt: toDbInstant(token.expiresAt),
            })),
          },
          events: {
            create:
              booking.chain === undefined
                ? { type: 'CREATED', actor: booking.actor ?? 'invitee' }
                : {
                    type: 'RESCHEDULED',
                    actor: 'invitee',
                    detail: { from: booking.chain.rescheduledFromId },
                  },
          },
        },
        select: { id: true },
      });
      await createBookingHostsRepository(tx).addHosts(created.id, booking.coHostIds ?? []);
      return created;
    },

    async lockBooking(bookingId) {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const row = await tx.booking.findUnique({ where: { id: bookingId }, select: recordSelect });
      return row === null ? null : toRecord(row);
    },

    async supersede(bookingId) {
      const { seriesId } = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'RESCHEDULED',
          events: { create: { type: 'RESCHEDULED', actor: 'invitee' } },
        },
        select: { seriesId: true },
      });
      // Phase 13 M5: a moved date leaves the series' rule (its new booking is inserted next).
      if (seriesId !== null) await touchSeries(tx, seriesId, { settle: false });
    },

    async revokeTokens(bookingId, purposes, now) {
      await tx.bookingToken.updateMany({
        where: { bookingId, purpose: { in: [...purposes] }, revokedAt: null },
        data: { revokedAt: toDbInstant(now) },
      });
    },

    async cancel(bookingId, { reason, by, now }) {
      const { seriesId } = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'CANCELLED',
          cancelReason: reason,
          cancelledBy: by,
          cancelledAt: toDbInstant(now),
          icsSequence: { increment: 1 },
          version: { increment: 1 },
          events: {
            create: {
              type: 'CANCELLED',
              actor: by,
              ...(reason === null ? {} : { detail: { reason } }),
            },
          },
        },
        select: { seriesId: true },
      });
      // Phase 13 M5: every path that cancels a date (invitee, owner, reschedule request) also
      // changes the series' calendar object; the last live date cancels the series.
      if (seriesId !== null) await touchSeries(tx, seriesId, { settle: true });
    },

    async outbox(type, payload) {
      await tx.domainEvent.create({
        data: { type, aggregateId: payload.bookingId, payload: payload },
      });
    },

    async addToken(bookingId, { purpose, tokenHash, expiresAt }) {
      await tx.bookingToken.create({
        data: { bookingId, purpose, tokenHash, expiresAt: toDbInstant(expiresAt) },
      });
    },

    async addHistory(bookingId, type, actor, detail) {
      await tx.bookingEvent.create({
        data: { bookingId, type, actor, ...(detail === undefined ? {} : { detail }) },
      });
    },

    async changeLocation(bookingId, location, meetingUrl) {
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          location: location as unknown as Prisma.InputJsonValue,
          meetingUrl,
          icsSequence: { increment: 1 },
          version: { increment: 1 },
        },
      });
    },

    async consumeRescheduleRequest(tokenHash, eventTypeId, now) {
      const { count } = await tx.bookingToken.updateMany({
        where: {
          tokenHash,
          purpose: 'RESCHEDULE_REQUEST',
          revokedAt: null,
          expiresAt: { gt: toDbInstant(now) },
          booking: { eventTypeId },
        },
        data: { revokedAt: toDbInstant(now) },
      });
      if (count === 0) return null;
      const token = await tx.bookingToken.findUnique({
        where: { tokenHash },
        select: { bookingId: true },
      });
      return token?.bookingId ?? null;
    },

    async lockPoll(pollId) {
      await tx.$queryRaw`SELECT id FROM polls WHERE id = ${pollId}::uuid FOR UPDATE`;
      return tx.poll.findUnique({ where: { id: pollId }, select: { status: true } });
    },

    async finalizePoll(pollId, { optionId, bookingId, now }) {
      // A poll that closed at its deadline keeps that time; an open one closes now.
      await tx.$executeRaw`
        UPDATE polls
        SET status = 'FINALIZED', finalized_option_id = ${optionId}::uuid,
            booking_id = ${bookingId}::uuid, closed_at = COALESCE(closed_at, ${toDbInstant(now)})
        WHERE id = ${pollId}::uuid`;
    },

    async consumeLink(linkId, bookingId, now) {
      const at = toDbInstant(now);
      const { count } = await tx.singleUseLink.updateMany({
        where: {
          id: linkId,
          usedAt: null,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
        },
        data: { usedAt: at, bookingId },
      });
      return count === 1;
    },

    async linkTimestamps(linkId) {
      const row = await tx.singleUseLink.findUnique({
        where: { id: linkId },
        select: { usedAt: true, revokedAt: true, expiresAt: true },
      });
      if (row === null) return null;
      const instant = (value: Date | null) => (value === null ? null : fromDbInstant(value));
      return {
        usedAt: instant(row.usedAt),
        revokedAt: instant(row.revokedAt),
        expiresAt: instant(row.expiresAt),
      };
    },

    async consumeSnippet(snippetId, bookingId, now) {
      const { count } = await tx.shareSnippet.updateMany({
        where: {
          id: snippetId,
          bookingId: null,
          revokedAt: null,
          expiresAt: { gt: toDbInstant(now) },
        },
        data: { bookingId },
      });
      return count === 1;
    },

    async snippetTimestamps(snippetId) {
      const row = await tx.shareSnippet.findUnique({
        where: { id: snippetId },
        select: { bookingId: true, revokedAt: true, expiresAt: true },
      });
      if (row === null) return null;
      return {
        bookingId: row.bookingId,
        revokedAt: row.revokedAt === null ? null : fromDbInstant(row.revokedAt),
        expiresAt: fromDbInstant(row.expiresAt),
      };
    },

    async setNoShow(bookingId, attendeeId, noShow) {
      const { count } = await tx.attendee.updateMany({
        where: { id: attendeeId, bookingId },
        data: { noShow },
      });
      return count > 0;
    },

    countHistory: (bookingId, type, audience) =>
      tx.bookingEvent.count({
        where: {
          bookingId,
          type,
          ...(audience === undefined ? {} : { detail: { path: ['audience'], equals: audience } }),
        },
      }),
  };
}

export type BookingRepository = ReturnType<typeof createBookingRepository>;
