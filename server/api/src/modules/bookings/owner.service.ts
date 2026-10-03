import { addDays, parseZone, startOfLocalDay, toIsoUtc } from '@scheduler/scheduling';
import type { LocalDate } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type {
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
}

const notFound = () => new NotFoundError('Booking not found');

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

export function createOwnerBookingService({ repository, manage, clock }: OwnerBookingServiceDeps) {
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
      };
      const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, query.tab);
      const [rows, counts] = await Promise.all([
        repository.page(query.tab, filter, cursor, query.limit),
        repository.counts(filter),
      ]);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > query.limit && last !== undefined
          ? encodeCursor({ key: sortKeyOf(query.tab, last), id: last.id, tab: query.tab })
          : null;
      return { items: page.map(itemOf), nextCursor, counts };
    },

    detail: async (hostId: string, uid: string): Promise<BookingDetail> =>
      detailOf(await owned(hostId, uid)),

    /** The owner may cancel any active booking, whatever the invitee policy says. */
    async cancel(hostId: string, uid: string, reason: string | null): Promise<BookingDetail> {
      const row = await owned(hostId, uid);
      await manage.cancelBooking(row.id, { by: 'owner', reason, hostId });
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
