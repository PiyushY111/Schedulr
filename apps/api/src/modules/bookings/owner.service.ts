import { toIsoUtc } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type {
  AttentionAction,
  BookingAttention,
  BookingDetail,
  BookingEmailView,
  BookingListItem,
  OwnerBookingsQuery,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { emailEventSummary } from '../../lib/email-summary';
import { NotFoundError } from '../../lib/errors';

import { decodeCursor, encodeCursor } from './cursor';
import { listFilterOf, sortKeyOf } from './list-filter';
import type { ManageService } from './manage.service';
import type { BookingEmailRow, OwnerBookingRepository, OwnerBookingRow } from './owner.repository';
import { seriesViewOf } from './recurring/series-view';
import type { SeriesRepository } from './recurring/series.repository';

export interface OwnerBookingServiceDeps {
  repository: OwnerBookingRepository;
  manage: Pick<ManageService, 'cancelBooking' | 'cancelAttendee' | 'cancelFuture'>;
  /** Phase 13 M5: the series a booking belongs to (the drawer lists its dates). */
  series: Pick<SeriesRepository, 'find'>;
  clock: Clock;
  /** Wakes the outbox relay after a "keep" (the scheduled relay is the safety net). */
  afterCommit?: () => Promise<void>;
}

const notFound = () => new NotFoundError('Booking not found');

/** Phase 9 M3: the flag as the owner's UI shows it. */
export function attentionOf(row: OwnerBookingRow): BookingAttention | null {
  if (row.attention === null) return null;
  return {
    reason: row.attention.reason === 'GOOGLE_EVENT_DELETED' ? 'deleted' : 'moved',
    at: toIsoUtc(row.attention.at),
    googleStartUtc: row.attention.googleStartUtc,
    googleEndUtc: row.attention.googleEndUtc,
  };
}

function itemOf(row: OwnerBookingRow): BookingListItem {
  const [invitee, ...others] = row.attendees.filter(
    (attendee) => row.seatLimit === null || attendee.status !== 'CANCELLED',
  );
  const { kind, label, text, href } = resolveLocation(
    row.location.location,
    { inviteePhone: row.location.inviteePhone, hostName: row.hostName, meetingUrl: row.meetingUrl },
    'host',
  );
  return {
    uid: row.uid,
    status: row.status,
    title: row.title,
    eventTypeId: row.eventTypeId,
    startUtc: toIsoUtc(row.start),
    endUtc: toIsoUtc(row.end),
    durationMin: row.durationMin,
    invitee: {
      name: invitee?.name ?? '',
      email: invitee?.email ?? '',
      timeZone: row.inviteeTimeZone,
    },
    guestCount: others.filter((a) => a.isGuest).length,
    location: { kind, label, text, href },
    cancelledAt: row.cancelledAt === null ? null : toIsoUtc(row.cancelledAt),
    cancelledBy:
      row.cancelledBy === 'owner' || row.cancelledBy === 'invitee' ? row.cancelledBy : null,
    emailIssue:
      row.emailIssue === null
        ? null
        : { kind: row.emailIssue.kind, at: toIsoUtc(row.emailIssue.at) },
    needsAttention: attentionOf(row),
    seats: row.seatLimit === null ? null : { limit: row.seatLimit, taken: row.seatsTaken },
    ...pendingOf(row),
  };
}

/** Phase 12 M2: what waits for the owner — the request itself, or a group's pending attendees. */
function pendingOf(
  row: OwnerBookingRow,
): Pick<BookingListItem, 'approvalExpiresAt' | 'pendingCount'> {
  if (row.seatLimit === null) {
    const at = row.status === 'PENDING' ? (row.approvalExpiresAt ?? null) : null;
    return { approvalExpiresAt: at === null ? null : toIsoUtc(at), pendingCount: 0 };
  }
  const expiries = row.attendees
    .filter((attendee) => attendee.status === 'PENDING')
    .map((attendee) => attendee.approvalExpiresAt ?? Number.MAX_SAFE_INTEGER);
  const first = expiries.length === 0 ? null : Math.min(...expiries);
  return {
    approvalExpiresAt: first === null ? null : toIsoUtc(first),
    pendingCount: expiries.length,
  };
}

function emailOf(row: BookingEmailRow): BookingEmailView {
  return {
    id: row.id,
    template: row.templateKey,
    to: row.toEmail,
    status: row.status as BookingEmailView['status'],
    createdAt: toIsoUtc(row.createdAt),
    sentAt: row.sentAt === null ? null : toIsoUtc(row.sentAt),
    lastEvent:
      row.lastEvent === null
        ? null
        : {
            type: row.lastEvent.type,
            at: toIsoUtc(row.lastEvent.at),
            summary: emailEventSummary(row.lastEvent.detail),
          },
  };
}

export function createOwnerBookingService({
  repository,
  manage,
  series,
  clock,
  afterCommit,
}: OwnerBookingServiceDeps) {
  async function detailOf(row: OwnerBookingRow): Promise<BookingDetail> {
    const [chain, emails, seriesRecord] = await Promise.all([
      repository.chainOf(row.icsUid),
      repository.emailsOf(row.icsUid),
      row.seriesId === null ? null : series.find(row.seriesId),
    ]);
    return {
      ...itemOf(row),
      attendees: row.attendees.map(({ id, name, email, isGuest, noShow, status }) => ({
        id,
        name,
        email,
        isGuest,
        noShow,
        status,
      })),
      answers: row.answers.map((answer) => ({
        label: answer.labelSnapshot,
        value: answer.value,
        attendeeId: answer.attendeeId,
      })),
      meetingUrl: row.meetingUrl,
      ownerNotes: row.ownerNotes,
      cancelReason: row.cancelReason,
      singleUseLinkId: row.singleUseLinkId,
      chain: chain.rows.map((link) => ({
        uid: link.uid,
        status: link.status,
        startUtc: toIsoUtc(link.start),
        endUtc: toIsoUtc(link.end),
      })),
      history: chain.history.map((event) => ({ ...event, at: toIsoUtc(event.at) })),
      emails: emails.map(emailOf),
      host: { userId: row.hostId, name: row.hostName },
      // Phase 13 M5: a series keeps one organizer for every date (not reassigned one by one).
      reassignable:
        row.eventKind === 'ROUND_ROBIN' &&
        row.seriesId === null &&
        (row.status === 'CONFIRMED' || row.status === 'PENDING') &&
        row.end > clock.now(),
      series: seriesRecord === null ? null : seriesViewOf(seriesRecord, clock.now()),
    };
  }

  async function owned(hostId: string, uid: string): Promise<OwnerBookingRow> {
    const row = await repository.findByUid(hostId, uid);
    if (row === null) throw notFound();
    return row;
  }

  return {
    /** A tab of bookings, newest-relevant first, with a keyset cursor and per-tab counts. */
    async list(hostId: string, query: OwnerBookingsQuery) {
      const filter = listFilterOf(
        hostId,
        query,
        await repository.ownerTimeZone(hostId),
        clock.now(),
      );
      const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, query.tab);
      const [rows, counts, attention] = await Promise.all([
        repository.page(query.tab, filter, cursor, query.limit),
        repository.counts(filter),
        repository.attentionCount(hostId),
      ]);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > query.limit && last !== undefined
          ? encodeCursor({ key: sortKeyOf(query.tab, last), id: last.id, tab: query.tab })
          : null;
      return { items: page.map(itemOf), nextCursor, counts, attention };
    },

    detail: async (hostId: string, uid: string): Promise<BookingDetail> =>
      detailOf(await owned(hostId, uid)),

    /**
     * The owner may cancel any active booking, whatever the invitee policy says. Phase 13 M5:
     * `future` cancels this date of a series and every later one.
     */
    async cancel(
      hostId: string,
      uid: string,
      reason: string | null,
      scope: 'one' | 'future' = 'one',
    ): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      if (scope === 'future' && row.seriesId !== null) {
        await manage.cancelFuture({
          seriesId: row.seriesId,
          from: row.start,
          by: 'owner',
          reason,
          hostIds: [hostId, ...row.hostIds],
        });
      } else {
        await manage.cancelBooking(row.id, { by: 'owner', reason, hostId });
      }
      // Phase 9 M3: cancelling answers a needs-attention flag too.
      if (row.attention !== null) await repository.clearAttention(row.id);
      return detailOf(await owned(hostId, uid));
    },

    /**
     * Phase 12: the owner gives one group attendee's seat back (any active seat, whatever the
     * invitee policy says). The last seat cancels the session.
     */
    async cancelAttendee(
      hostId: string,
      uid: string,
      attendeeId: string,
      reason: string | null,
    ): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      if (row.seatLimit === null || !row.attendees.some((attendee) => attendee.id === attendeeId))
        throw notFound();
      await manage.cancelAttendee(hostId, attendeeId, { by: 'owner', reason });
      return detailOf(await owned(hostId, uid));
    },

    /**
     * Phase 9 M3: the owner's answer to a booking whose Google event changed outside the app.
     * `keep` writes the booking back to Google, `cancel` is the normal owner cancellation (emails
     * included), `dismiss` only clears the flag. A booking without a flag is left as it is.
     */
    async resolveAttention(
      hostId: string,
      uid: string,
      action: AttentionAction,
    ): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      if (row.attention !== null) {
        switch (action) {
          case 'keep':
            await repository.restoreCalendar({
              bookingId: row.id,
              hostId,
              version: row.version,
              requestedAt: clock.now(),
            });
            await afterCommit?.();
            break;
          case 'cancel':
            await manage.cancelBooking(row.id, { by: 'owner', reason: null, hostId });
            await repository.clearAttention(row.id);
            break;
          case 'dismiss':
            await repository.clearAttention(row.id);
            break;
        }
      }
      return detailOf(await owned(hostId, uid));
    },

    async setNotes(hostId: string, uid: string, ownerNotes: string | null): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      await repository.setNotes(row.id, ownerNotes === '' ? null : ownerNotes);
      return detailOf(await owned(hostId, uid));
    },
  };
}

export type OwnerBookingService = ReturnType<typeof createOwnerBookingService>;
