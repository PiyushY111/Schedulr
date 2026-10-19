import { bookingIcs, seriesIcs, seriesTimesOf } from '@scheduler/integrations';
import type { BookingIcsSource, SeriesIcsSource } from '@scheduler/integrations';
import { resolveLocation } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { NotFoundError } from '../../lib/errors';
import { hashToken } from '../../lib/tokens';

import { forAttendee } from './booking.repository';
import type { BookingRecord, BookingRepository } from './booking.repository';
import { datesOf } from './recurring/series-view';
import type { SeriesRecord, SeriesRepository } from './recurring/series.repository';

export interface IcsSettings {
  organizerEmail: string;
  apiUrl: string;
  webUrl: string;
}

/** A booking as the invitee's calendar file sees it (the first non-guest attendee invited). */
export function icsSourceOf(record: BookingRecord): BookingIcsSource {
  const [invitee, ...rest] = record.attendees;
  const where = resolveLocation(
    record.location.location,
    {
      inviteePhone: record.location.inviteePhone,
      hostName: record.hostName,
      meetingUrl: record.meetingUrl,
    },
    'invitee',
  );
  return {
    uid: record.uid,
    icsUid: record.icsUid,
    icsSequence: record.icsSequence,
    status: record.status,
    start: record.start,
    end: record.end,
    title: record.title,
    hostName: record.hostName,
    invitee: { name: invitee?.name ?? '', email: invitee?.email ?? '' },
    guests: rest.filter((attendee) => attendee.isGuest).map(({ name, email }) => ({ name, email })),
    locationText: where.text,
    meetingUrl: record.meetingUrl,
  };
}

const LIVE: ReadonlySet<string> = new Set(['CONFIRMED', 'PENDING']);

/**
 * Phase 13 M5: the whole series as one calendar object, whichever of its dates' links was used:
 * cancelled dates are EXDATEs, moved ones RECURRENCE-ID overrides, the people and place the
 * booking's own.
 */
export function seriesIcsSourceOf(record: BookingRecord, series: SeriesRecord): SeriesIcsSource {
  const single = icsSourceOf(record);
  return {
    uid: record.uid,
    icsUid: series.icsUid,
    icsSequence: series.icsSequence,
    status: series.status,
    timeZone: series.timeZone,
    freq: series.freq,
    count: series.count,
    until: series.until,
    ...seriesTimesOf(
      datesOf(series).map(({ rule, holder }) => ({
        ruleStart: rule.start,
        ruleEnd: rule.end,
        holderStart: holder.start,
        holderEnd: holder.end,
        live: LIVE.has(holder.status),
        moved: holder !== rule,
      })),
    ),
    title: single.title,
    hostName: single.hostName,
    invitee: single.invitee,
    guests: single.guests,
    locationText: single.locationText,
    meetingUrl: series.meetingUrl ?? single.meetingUrl,
  };
}

export function createIcsService(deps: {
  bookings: BookingRepository;
  series: Pick<SeriesRepository, 'find'>;
  clock: Clock;
  settings: IcsSettings;
}) {
  return {
    /** `GET /public/bookings/:uid/ics?token=`: any problem with the token is the same 404. */
    async download(uid: string, token: string | undefined): Promise<string> {
      const now = deps.clock.now();
      const found =
        token === undefined ? null : await deps.bookings.findByToken(hashToken(token), 'ICS', now);
      // Phase 12: a group attendee's file shows only them (a cancelled seat reads as cancelled).
      const record = found?.attendeeId ? forAttendee(found, found.attendeeId) : found;
      if (record?.uid !== uid) throw new NotFoundError('Not found');
      const options = {
        organizerEmail: deps.settings.organizerEmail,
        apiHost: new URL(deps.settings.apiUrl).hostname,
        webUrl: deps.settings.webUrl,
        now,
      };
      const series = record.seriesId === null ? null : await deps.series.find(record.seriesId);
      return series === null
        ? bookingIcs(icsSourceOf(record), options)
        : seriesIcs(seriesIcsSourceOf(record, series), options);
    },
  };
}

export type IcsService = ReturnType<typeof createIcsService>;
