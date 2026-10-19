import { createHash, randomBytes } from 'node:crypto';

import { z } from 'zod';

import type { Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { locationSchema, parseStoredChannels, seriesDatesOf } from '@scheduler/shared';
import type { Location, NotificationChannels } from '@scheduler/shared';

import { systemClock } from '../../lib/clock';
import type { Clock } from '../../lib/clock';
import type { Database } from '../../lib/db';
import type { WriteResult } from '../calendar-write/ports';

export interface LocationSnapshot {
  location: Location | null;
  inviteePhone: string | null;
}

const snapshotSchema = z.object({
  location: locationSchema.nullable(),
  inviteePhone: z.string().nullable(),
});

/** A booking's stored location JSON; anything unreadable is "no location". */
export function locationSnapshotOf(json: unknown): LocationSnapshot {
  const snapshot = snapshotSchema.safeParse(json);
  return snapshot.success ? snapshot.data : { location: null, inviteePhone: null };
}

/** What every booking side effect (calendar, emails, .ics) is built from. */
export interface EffectsView {
  id: string;
  uid: string;
  icsUid: string;
  icsSequence: number;
  version: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  start: EpochMs;
  end: EpochMs;
  createdAt: EpochMs;
  title: string;
  hostId: string;
  hostName: string;
  hostEmail: string;
  hostTimeZone: string;
  inviteeTimeZone: string;
  location: LocationSnapshot;
  meetingUrl: string | null;
  cancelReason: string | null;
  /** Phase 7 email templates. */
  cancelledBy: 'owner' | 'invitee' | null;
  hostUsername: string;
  hostTimeFormat: 'H12' | 'H24';
  /** Phase 10 M5: which booking changes the owner wants by email (and push). */
  ownerChannels: NotificationChannels;
  eventSlug: string;
  /** The replaced booking's time (reschedule emails show it struck through). */
  previous: { start: EpochMs; end: EpochMs } | null;
  /**
   * `noShow`: Phase 10 M3 (marked by the owner after the start). Phase 12: only attendees who
   * hold a seat (CONFIRMED / PENDING); those who gave theirs up are in `departed`.
   */
  attendees: EffectsAttendee[];
  /** Phase 12: group attendees who cancelled, were declined, expired (or moved away). */
  departed: EffectsAttendee[];
  /** Phase 12 M2: group attendees whose request waits for the owner (not yet in the meeting). */
  pending: EffectsAttendee[];
  /** Phase 12 M2: when a PENDING booking's request expires (per attendee for a group). */
  approvalExpiresAt: EpochMs | null;
  /** Phase 12: set on a group session (its snapshot seat limit); null for any other booking. */
  seatLimit: number | null;
  seatsTaken: number;
  /** Phase 12: the event lets invitees see who else joined. */
  showAttendees: boolean;
  /** `attendeeId`: Phase 12, whose answer in a group session (null otherwise). */
  answers: { labelSnapshot: string; value: unknown; attendeeId: string | null }[];
  /** The first booking of the reschedule chain: the calendar event is keyed by it. */
  rootBookingId: string;
  hasDestination: boolean;
  /** A calendar write for this version failed for good (then Meet emails stop waiting). */
  calendarFailed: boolean;
  /** Phase 10 M3 (D3): where the follow-up's feedback link goes. */
  feedback: { mode: 'BUILTIN' | 'EXTERNAL'; url: string | null };
  /**
   * Phase 13 M2: a collective booking's other hosts (the organizer is `host*`). They are invited
   * to the organizer's Google event and get the owner-side emails and reminders themselves.
   */
  coHosts: EffectsHost[];
  /** Phase 13 M5: the rule date this booking is (null: detached, or not in a series). */
  occurrenceIndex: number | null;
  /** Phase 13 M5: the series the booking belongs to. */
  series: EffectsSeries | null;
  /** Phase 13 M6: the event, and whether a freed time of it goes to its waitlist. */
  eventTypeId: string;
  waitlistEnabled: boolean;
}

/** Phase 13 M5: one date of a series' rule, and the booking that holds it now. */
export interface EffectsSeriesDate {
  index: number;
  ruleStart: EpochMs;
  ruleEnd: EpochMs;
  holderId: string;
  holderStart: EpochMs;
  holderEnd: EpochMs;
  holderStatus: EffectsView['status'];
  /** Rescheduled away from the rule's date (detached). */
  moved: boolean;
}

/** Phase 13 M5: a recurring series as its calendar event and emails need it. */
export interface EffectsSeries {
  id: string;
  freq: 'WEEKLY' | 'BIWEEKLY';
  count: number;
  timeZone: string;
  status: 'ACTIVE' | 'CANCELLED';
  until: EpochMs | null;
  icsUid: string;
  icsSequence: number;
  /** The series' calendar writes are versioned by this. */
  version: number;
  meetingUrl: string | null;
  /** The rule's first date: the series' Google event carries its id (`schedulerBookingId`). */
  anchorBookingId: string;
  dates: EffectsSeriesDate[];
}

/** Phase 13 M2: one non-organizer host, as their own emails need them. */
export interface EffectsHost {
  userId: string;
  name: string;
  email: string;
  timeZone: string;
  timeFormat: 'H12' | 'H24';
  channels: NotificationChannels;
}

export interface EffectsAttendee {
  id: string;
  name: string;
  email: string;
  isGuest: boolean;
  noShow: boolean;
  timeZone: string | null;
  /** Phase 12 M2: a pending attendee's request expiry. */
  approvalExpiresAt?: EpochMs | null;
}

export interface OutboxRow {
  id: string;
  type: string;
  aggregateId: string;
  payload: unknown;
}

export type HistoryType = 'CALENDAR_SYNCED' | 'CALENDAR_FAILED' | 'EMAIL_SENT' | 'EMAIL_FAILED';

const viewSelect = {
  id: true,
  uid: true,
  icsUid: true,
  icsSequence: true,
  version: true,
  status: true,
  startUtc: true,
  endUtc: true,
  createdAt: true,
  title: true,
  hostId: true,
  inviteeTimeZone: true,
  location: true,
  meetingUrl: true,
  cancelReason: true,
  cancelledBy: true,
  host: {
    select: {
      name: true,
      email: true,
      timeZone: true,
      timeFormat: true,
      notificationPreference: { select: { channels: true } },
    },
  },
  seatLimit: true,
  seatsTaken: true,
  approvalExpiresAt: true,
  eventType: {
    select: {
      slug: true,
      // The public page (rebook, reschedule links) is the event owner's, never a co-host's.
      owner: { select: { username: true } },
      settings: {
        select: {
          feedbackMode: true,
          feedbackUrl: true,
          showAttendees: true,
          waitlistEnabled: true,
        },
      },
    },
  },
  hosts: {
    where: { role: 'HOST' },
    select: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          timeZone: true,
          timeFormat: true,
          notificationPreference: { select: { channels: true } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
  rescheduledFrom: { select: { startUtc: true, endUtc: true } },
  attendees: {
    select: {
      id: true,
      name: true,
      email: true,
      isGuest: true,
      noShow: true,
      timeZone: true,
      status: true,
      approvalExpiresAt: true,
    },
    orderBy: [{ isGuest: 'asc' }, { createdAt: 'asc' }],
  },
  answers: { select: { labelSnapshot: true, value: true, attendeeId: true } },
  events: { where: { type: 'CALENDAR_FAILED' }, select: { detail: true } },
  occurrenceIndex: true,
  eventTypeId: true,
  series: {
    select: {
      id: true,
      freq: true,
      count: true,
      timeZone: true,
      status: true,
      untilUtc: true,
      icsUid: true,
      icsSequence: true,
      version: true,
      meetingUrl: true,
      bookings: {
        select: {
          id: true,
          occurrenceIndex: true,
          recurrenceIdUtc: true,
          startUtc: true,
          endUtc: true,
          status: true,
        },
      },
    },
  },
} as const satisfies Prisma.BookingSelect;

type SeriesRow = NonNullable<Prisma.BookingGetPayload<{ select: typeof viewSelect }>['series']>;

/** Phase 13 M5: the series with each rule date's holder (the same rule as the API's). */
function seriesOf(row: SeriesRow): EffectsSeries {
  const members = row.bookings.map((booking) => ({
    id: booking.id,
    occurrenceIndex: booking.occurrenceIndex,
    recurrenceId: booking.recurrenceIdUtc === null ? null : fromDbInstant(booking.recurrenceIdUtc),
    start: fromDbInstant(booking.startUtc),
    end: fromDbInstant(booking.endUtc),
    status: booking.status,
  }));
  const dates = seriesDatesOf(members).map(({ rule, holder }) => ({
    index: rule.occurrenceIndex ?? 0,
    ruleStart: rule.start,
    ruleEnd: rule.end,
    holderId: holder.id,
    holderStart: holder.start,
    holderEnd: holder.end,
    holderStatus: holder.status,
    moved: holder !== rule,
  }));
  const anchor = members.find((member) => member.occurrenceIndex === 0);
  return {
    id: row.id,
    freq: row.freq,
    count: row.count,
    timeZone: row.timeZone,
    status: row.status,
    until: row.untilUtc === null ? null : fromDbInstant(row.untilUtc),
    icsUid: row.icsUid,
    icsSequence: row.icsSequence,
    version: row.version,
    meetingUrl: row.meetingUrl,
    anchorBookingId: anchor?.id ?? row.bookings[0]?.id ?? row.id,
    dates,
  };
}

const isActive = ({ status }: { status: string }) => status === 'CONFIRMED' || status === 'PENDING';
const attendeeOf = ({
  status: _status,
  approvalExpiresAt,
  ...attendee
}: Omit<EffectsAttendee, 'approvalExpiresAt'> & {
  status: string;
  approvalExpiresAt: Date | null;
}): EffectsAttendee => ({
  ...attendee,
  approvalExpiresAt: approvalExpiresAt === null ? null : fromDbInstant(approvalExpiresAt),
});

const RELAY_ATTEMPT_LIMIT = 20;
/** 256-bit link tokens, like every other emailed token. */
const FEEDBACK_TOKEN_BYTES = 32;

/** The worker's only Prisma caller for bookings and the outbox. */
export function createBookingEffectsRepository(prisma: Database, clock: Clock = systemClock) {
  // The chain's first row. Phase 13 M5: a detached series date starts a chain of its own (a new
  // calendar UID) while still pointing at the date it replaced, so "first" is by creation.
  const rootOf = async (icsUid: string): Promise<string | null> =>
    (
      await prisma.booking.findFirst({
        where: { icsUid },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      })
    )?.id ?? null;

  /**
   * The chain row at `version`, found from the root id a calendar write carries. Phase 12: a group
   * session is its own one-row chain whose version moves with every join, so it is the row.
   */
  const chainRow = async (rootBookingId: string, version: number) => {
    const root = await prisma.booking.findUnique({
      where: { id: rootBookingId },
      select: { id: true, icsUid: true, seatLimit: true },
    });
    if (root === null) return null;
    if (root.seatLimit !== null) return { id: root.id };
    return prisma.booking.findFirst({
      where: { icsUid: root.icsUid, version },
      select: { id: true },
    });
  };

  const addHistory = async (
    bookingId: string,
    type: HistoryType,
    detail: Prisma.InputJsonValue,
  ) => {
    await prisma.bookingEvent.create({ data: { bookingId, type, actor: 'system', detail } });
  };

  return {
    async load(bookingId: string): Promise<EffectsView | null> {
      const row = await prisma.booking.findUnique({ where: { id: bookingId }, select: viewSelect });
      if (row === null) return null;
      const [rootBookingId, destination] = await Promise.all([
        rootOf(row.icsUid),
        prisma.calendar.count({ where: { userId: row.hostId, isDestination: true } }),
      ]);
      return {
        id: row.id,
        uid: row.uid,
        icsUid: row.icsUid,
        icsSequence: row.icsSequence,
        version: row.version,
        status: row.status,
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        createdAt: fromDbInstant(row.createdAt),
        title: row.title,
        hostId: row.hostId,
        hostName: row.host.name,
        hostEmail: row.host.email,
        hostTimeZone: row.host.timeZone,
        inviteeTimeZone: row.inviteeTimeZone,
        location: locationSnapshotOf(row.location),
        meetingUrl: row.meetingUrl,
        cancelReason: row.cancelReason,
        cancelledBy:
          row.cancelledBy === 'owner' || row.cancelledBy === 'invitee' ? row.cancelledBy : null,
        hostUsername: row.eventType.owner.username,
        hostTimeFormat: row.host.timeFormat,
        ownerChannels: parseStoredChannels(row.host.notificationPreference?.channels ?? null),
        eventSlug: row.eventType.slug,
        previous:
          row.rescheduledFrom === null
            ? null
            : {
                start: fromDbInstant(row.rescheduledFrom.startUtc),
                end: fromDbInstant(row.rescheduledFrom.endUtc),
              },
        attendees: row.attendees.filter(({ status }) => status === 'CONFIRMED').map(attendeeOf),
        pending: row.attendees.filter(({ status }) => status === 'PENDING').map(attendeeOf),
        departed: row.attendees.filter((attendee) => !isActive(attendee)).map(attendeeOf),
        approvalExpiresAt:
          row.approvalExpiresAt === null ? null : fromDbInstant(row.approvalExpiresAt),
        seatLimit: row.seatLimit,
        seatsTaken: row.seatsTaken,
        showAttendees: row.eventType.settings?.showAttendees ?? false,
        answers: row.answers,
        rootBookingId: rootBookingId ?? row.id,
        hasDestination: destination > 0,
        calendarFailed: row.events.some(
          (event) => (event.detail as { version?: number } | null)?.version === row.version,
        ),
        feedback: {
          mode: row.eventType.settings?.feedbackMode ?? 'BUILTIN',
          url: row.eventType.settings?.feedbackUrl ?? null,
        },
        coHosts: row.hosts.map(({ user }) => ({
          userId: user.id,
          name: user.name,
          email: user.email,
          timeZone: user.timeZone,
          timeFormat: user.timeFormat,
          channels: parseStoredChannels(user.notificationPreference?.channels ?? null),
        })),
        occurrenceIndex: row.occurrenceIndex,
        series: row.series === null ? null : seriesOf(row.series),
        eventTypeId: row.eventTypeId,
        waitlistEnabled: row.eventType.settings?.waitlistEnabled ?? false,
      };
    },

    /**
     * Claims up to `limit` unpublished outbox rows (FOR UPDATE SKIP LOCKED, so concurrent relays
     * never take the same row), hands each to `handle`, and marks the handled ones published.
     * A failing row only gets `attempts + 1` and stays for the next run.
     */
    async relayBatch(
      limit: number,
      handle: (row: OutboxRow) => Promise<void>,
    ): Promise<{ published: number; failed: number }> {
      return prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<
            { id: string; type: string; aggregate_id: string; payload: unknown }[]
          >`
            SELECT id, type, aggregate_id, payload FROM domain_events
            WHERE published_at IS NULL AND attempts < ${RELAY_ATTEMPT_LIMIT}
            ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
          const done: string[] = [];
          const failed: string[] = [];
          for (const row of rows) {
            try {
              await handle({
                id: row.id,
                type: row.type,
                aggregateId: row.aggregate_id,
                payload: row.payload,
              });
              done.push(row.id);
            } catch {
              failed.push(row.id);
            }
          }
          if (done.length > 0) {
            await tx.domainEvent.updateMany({
              where: { id: { in: done } },
              data: { publishedAt: toDbInstant(clock.now()) },
            });
          }
          if (failed.length > 0) {
            await tx.domainEvent.updateMany({
              where: { id: { in: failed } },
              data: { attempts: { increment: 1 } },
            });
          }
          return { published: done.length, failed: failed.length };
        },
        { timeout: 30_000 },
      );
    },

    /** Stores Google's event id and Meet link on the chain row the write was for. */
    async recordWrite(result: WriteResult): Promise<void> {
      const row = await chainRow(result.bookingId, result.version);
      if (row === null) return;
      await prisma.booking.update({
        where: { id: row.id },
        data: {
          externalEventId: result.externalEventId,
          ...(result.meetingUrl === null ? {} : { meetingUrl: result.meetingUrl }),
        },
      });
      await addHistory(row.id, 'CALENDAR_SYNCED', {
        version: result.version,
        conferenceStatus: result.conferenceStatus,
      });
    },

    /**
     * Phase 13 M5: a series' Google event. Its id and Meet link go onto the series (versions only
     * move forward); the link reaches every live date of the rule that has none yet, for their
     * emails and pages. The history is on the series' first date.
     */
    async recordSeriesWrite(seriesId: string, result: WriteResult): Promise<void> {
      const { count } = await prisma.recurringSeries.updateMany({
        where: { id: seriesId, version: { lte: result.version } },
        data: {
          externalEventId: result.externalEventId,
          ...(result.meetingUrl === null ? {} : { meetingUrl: result.meetingUrl }),
        },
      });
      if (count === 0) return;
      if (result.meetingUrl !== null) {
        await prisma.booking.updateMany({
          where: {
            seriesId,
            occurrenceIndex: { not: null },
            status: { in: ['CONFIRMED', 'PENDING'] },
            meetingUrl: null,
          },
          data: { meetingUrl: result.meetingUrl },
        });
      }
      await addHistory(result.bookingId, 'CALENDAR_SYNCED', {
        version: result.version,
        seriesId,
        conferenceStatus: result.conferenceStatus,
      });
    },

    /** Phase 13 M5: recorded on the series' first date, at its own version (Meet emails stop waiting). */
    async recordSeriesWriteFailure(failure: {
      bookingId: string;
      seriesId: string;
      error: string;
    }): Promise<void> {
      const anchor = await prisma.booking.findUnique({
        where: { id: failure.bookingId },
        select: { id: true, version: true },
      });
      if (anchor !== null)
        await addHistory(anchor.id, 'CALENDAR_FAILED', {
          version: anchor.version,
          seriesId: failure.seriesId,
          error: failure.error,
        });
    },

    async recordWriteFailure(failure: {
      bookingId: string;
      version: number;
      error: string;
    }): Promise<void> {
      const row = await chainRow(failure.bookingId, failure.version);
      if (row !== null)
        await addHistory(row.id, 'CALENDAR_FAILED', {
          version: failure.version,
          error: failure.error,
        });
    },

    addHistory,

    /**
     * Phase 10 M3: a FEEDBACK link token for the built-in feedback page. Only its sha256 is
     * stored (same scheme as the API's lib/tokens.ts); the raw value goes into the email once.
     */
    async createFeedbackToken(bookingId: string, expiresAt: EpochMs): Promise<string> {
      const token = randomBytes(FEEDBACK_TOKEN_BYTES).toString('base64url');
      await prisma.bookingToken.create({
        data: {
          bookingId,
          purpose: 'FEEDBACK',
          tokenHash: createHash('sha256').update(token).digest('hex'),
          expiresAt: toDbInstant(expiresAt),
        },
      });
      return token;
    },

    purgeDomainEvents: async (publishedBefore: Date) =>
      (await prisma.domainEvent.deleteMany({ where: { publishedAt: { lt: publishedBefore } } }))
        .count,
  };
}

export type BookingEffectsRepository = ReturnType<typeof createBookingEffectsRepository>;
