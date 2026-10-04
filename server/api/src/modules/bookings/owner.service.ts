import { addDays, parseZone, startOfLocalDay, toIsoUtc } from '@scheduler/scheduling';
import type { LocalDate } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type {
  AttentionAction,
  BookingAttention,
  BookingDetail,
  BookingEmailView,
  BookingListItem,
  BookingTab,
  OwnerBookingsQuery,
} from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { NotFoundError } from '../../lib/errors';

import { decodeCursor, encodeCursor } from './cursor';
import type { ManageService } from './manage.service';
import type {
  BookingEmailRow,
  OwnerBookingRepository,
  OwnerBookingRow,
  OwnerListFilter,
} from './owner.repository';

export interface OwnerBookingServiceDeps {
  repository: OwnerBookingRepository;
  manage: Pick<ManageService, 'cancelBooking'>;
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
  const [invitee, ...others] = row.attendees;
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
  };
}

/** A short, owner-readable reason from an email event's detail (SMTP reply or DSN diagnostic). */
function summaryOf(detail: unknown): string | null {
  if (typeof detail !== 'object' || detail === null) return null;
  const fields = detail as Record<string, unknown>;
  const text = [fields.diagnostic, fields.response, fields.reason].find(
    (value) => typeof value === 'string',
  );
  return typeof text === 'string' ? text.slice(0, 200) : null;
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
            summary: summaryOf(row.lastEvent.detail),
          },
  };
}

const sortKeyOf = (tab: BookingTab, row: OwnerBookingRow) =>
  toIsoUtc(tab === 'cancelled' ? (row.cancelledAt ?? row.start) : row.start);

export function createOwnerBookingService({
  repository,
  manage,
  clock,
  afterCommit,
}: OwnerBookingServiceDeps) {
  async function detailOf(row: OwnerBookingRow): Promise<BookingDetail> {
    const [chain, emails] = await Promise.all([
      repository.chainOf(row.icsUid),
      repository.emailsOf(row.icsUid),
    ]);
    return {
      ...itemOf(row),
      attendees: row.attendees.map(({ name, email, isGuest }) => ({ name, email, isGuest })),
      answers: row.answers.map((answer) => ({ label: answer.labelSnapshot, value: answer.value })),
      meetingUrl: row.meetingUrl,
      ownerNotes: row.ownerNotes,
      cancelReason: row.cancelReason,
      chain: chain.rows.map((link) => ({
        uid: link.uid,
        status: link.status,
        startUtc: toIsoUtc(link.start),
        endUtc: toIsoUtc(link.end),
      })),
      history: chain.history.map((event) => ({ ...event, at: toIsoUtc(event.at) })),
      emails: emails.map(emailOf),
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
      const zone = parseZone(await repository.ownerTimeZone(hostId));
      const range =
        query.from === undefined && query.to === undefined
          ? undefined
          : {
              start: query.from === undefined ? 0 : startOfLocalDay(query.from as LocalDate, zone),
              end:
                query.to === undefined
                  ? Number.MAX_SAFE_INTEGER
                  : startOfLocalDay(addDays(query.to as LocalDate, 1), zone),
            };
      const filter: OwnerListFilter = {
        hostId,
        now: clock.now(),
        eventTypeId: query.eventTypeId,
        range,
        q: query.q,
        needsAttention: query.needsAttention,
      };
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

    /** The owner may cancel any active booking, whatever the invitee policy says. */
    async cancel(hostId: string, uid: string, reason: string | null): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      await manage.cancelBooking(row.id, { by: 'owner', reason, hostId });
      // Phase 9 M3: cancelling answers a needs-attention flag too.
      if (row.attention !== null) await repository.clearAttention(row.id);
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
