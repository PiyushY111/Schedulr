import { resolveLocation } from '@scheduler/shared';
import type { OwnerBookingsQuery } from '@scheduler/shared';

import type { Clock } from '../../../lib/clock';
import { listFilterOf, sortKeyOf } from '../list-filter';
import type { OwnerBookingRepository, OwnerBookingRow } from '../owner.repository';

import { csvLine, UTF8_BOM } from './csv';
import type { CsvValue } from './csv';

/** Rows per database page: memory stays flat however long the export. */
export const EXPORT_PAGE_SIZE = 500;

export type ExportRepository = Pick<
  OwnerBookingRepository,
  'page' | 'ownerTimeZone' | 'questionsFor'
>;

export interface BookingExportDeps {
  repository: ExportRepository;
  clock: Clock;
}

const FIXED_COLUMNS = [
  'Booking ID',
  'Status',
  'Event',
  'Start',
  'End',
  'Time zone',
  'Invitee',
  'Email',
  'Guests',
  'Location',
  'Meeting URL',
  'Created at',
  'Cancel reason',
  'No-show',
] as const;

/** `2026-10-07 10:00` in the owner's zone (sv-SE formats ISO-like, 24-hour). */
function localTime(zone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return (instant: number) => format.format(instant);
}

const answerText = (value: unknown): CsvValue =>
  Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? value
      : null;

/**
 * Phase 10 M3 `GET /bookings/export.csv`: every booking matching the list's filters (same
 * schema, same filter function), as CSV in the owner's zone. A generator of chunks, paged by
 * keyset cursor, stopping as soon as `signal` aborts (the client went away).
 */
export function createBookingExport({ repository, clock }: BookingExportDeps) {
  return async function* exportCsv(
    hostId: string,
    query: OwnerBookingsQuery,
    signal?: AbortSignal,
  ): AsyncGenerator<string> {
    const zone = await repository.ownerTimeZone(hostId);
    const filter = listFilterOf(hostId, query, zone, clock.now());
    const questions = await repository.questionsFor(hostId, query.eventTypeId);
    // One column per distinct label: events sharing a question share its column.
    const labels = [...new Set(questions.map((question) => question.label))];
    const labelOf = new Map(questions.map((question) => [question.id, question.label]));
    const time = localTime(zone);

    const lineOf = (row: OwnerBookingRow) => {
      const [invitee, ...others] = row.attendees;
      const where = resolveLocation(
        row.location.location,
        {
          inviteePhone: row.location.inviteePhone,
          hostName: row.hostName,
          meetingUrl: row.meetingUrl,
        },
        'host',
      );
      const answers = new Map(
        row.answers.map((answer) => [
          labelOf.get(answer.questionId) ?? answer.labelSnapshot,
          answer.value,
        ]),
      );
      return csvLine([
        row.uid,
        row.status,
        row.title,
        time(row.start),
        time(row.end),
        zone,
        invitee?.name,
        invitee?.email,
        others.filter((attendee) => attendee.isGuest).map((attendee) => attendee.email),
        where.kind === 'none' ? null : where.text,
        row.meetingUrl,
        time(row.createdAt),
        row.cancelReason,
        row.attendees.filter((attendee) => attendee.noShow).map((attendee) => attendee.name),
        ...labels.map((label) => answerText(answers.get(label))),
      ]);
    };

    yield UTF8_BOM + csvLine([...FIXED_COLUMNS, ...labels]);
    let cursor: { key: string; id: string; tab: typeof query.tab } | undefined;
    for (;;) {
      if (signal?.aborted === true) return;
      const rows = await repository.page(query.tab, filter, cursor, EXPORT_PAGE_SIZE);
      const page = rows.slice(0, EXPORT_PAGE_SIZE);
      if (page.length > 0) yield page.map(lineOf).join('');
      const last = page.at(-1);
      if (rows.length <= EXPORT_PAGE_SIZE || last === undefined) return;
      cursor = { key: sortKeyOf(query.tab, last), id: last.id, tab: query.tab };
    }
  };
}

export type BookingExport = ReturnType<typeof createBookingExport>;
