import { icsLocalDateTime, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs, IanaZone } from '@scheduler/scheduling';

import { escapeText, paramValue } from './escape';
import { foldLine } from './fold';

export interface IcsPerson {
  name: string;
  email: string;
}

/** One VEVENT. */
export interface IcsEventInput {
  /** Stable for the whole reschedule chain (`Booking.icsUid`). */
  uid: string;
  /** `Booking.icsSequence`: 0 on create, +1 on every reschedule and cancel. */
  sequence: number;
  dtstamp: EpochMs;
  start: EpochMs;
  end: EpochMs;
  summary: string;
  description: string;
  location: string | null;
  url: string | null;
  organizer: IcsPerson;
  attendees: readonly IcsPerson[];
  status: 'CONFIRMED' | 'CANCELLED';
}

export interface IcsInput extends IcsEventInput {
  method: 'REQUEST' | 'CANCEL';
}

/**
 * Phase 13 M5: times written as wall time in a zone (`;TZID=`, with a VTIMEZONE in the file), as
 * a series needs so that its rule keeps the local time across DST changes.
 */
export interface ZonedTiming {
  zone: IanaZone;
  /** `RRULE:` value (the series master). */
  rrule?: string;
  /** Original starts the series leaves out. */
  exdates?: readonly EpochMs[];
  /** The original start an override replaces (a detached occurrence). */
  recurrenceId?: EpochMs;
}

const MAX_TEXT = 4000;

/** `20261005T043000Z`: always UTC, so a single booking needs no VTIMEZONE block. */
const utc = (instant: EpochMs) => toIsoUtc(instant).replace(/[-:]/g, '');
const text = (value: string) => escapeText(value.slice(0, MAX_TEXT));
// Addresses are validated emails; strip anything that could still break a line.
const mailto = (email: string) => `mailto:${email.replace(/[\s"<>]/g, '')}`;

function timingLines(input: IcsEventInput, zoned: ZonedTiming | undefined): string[] {
  if (zoned === undefined) return [`DTSTART:${utc(input.start)}`, `DTEND:${utc(input.end)}`];
  const local = (name: string, instant: EpochMs) =>
    `${name};TZID=${zoned.zone}:${icsLocalDateTime(instant, zoned.zone)}`;
  return [
    ...(zoned.recurrenceId === undefined ? [] : [local('RECURRENCE-ID', zoned.recurrenceId)]),
    local('DTSTART', input.start),
    local('DTEND', input.end),
    ...(zoned.rrule === undefined ? [] : [`RRULE:${zoned.rrule}`]),
    ...(zoned.exdates ?? []).map((instant) => local('EXDATE', instant)),
  ];
}

/** The lines of one VEVENT (unfolded). Invitee text is escaped and capped. */
export function veventLines(input: IcsEventInput, zoned?: ZonedTiming): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${text(input.uid)}`,
    `SEQUENCE:${String(input.sequence)}`,
    `DTSTAMP:${utc(input.dtstamp)}`,
    ...timingLines(input, zoned),
    `SUMMARY:${text(input.summary)}`,
    ...(input.description === '' ? [] : [`DESCRIPTION:${text(input.description)}`]),
    ...(input.location === null ? [] : [`LOCATION:${text(input.location)}`]),
    ...(input.url === null ? [] : [`URL:${input.url}`]),
    `ORGANIZER;CN=${paramValue(input.organizer.name)}:${mailto(input.organizer.email)}`,
    ...input.attendees.map(
      (attendee) =>
        `ATTENDEE;CN=${paramValue(attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:${mailto(attendee.email)}`,
    ),
    `STATUS:${input.status}`,
    'TRANSP:OPAQUE',
    'END:VEVENT',
  ];
}

/** A VCALENDAR around already-built components: folded, CRLF-terminated, UTF-8. */
export function calendarOf(method: IcsInput['method'], components: readonly string[]): string {
  const calendar = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Schedulr//Booking//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    ...components,
    'END:VCALENDAR',
  ];
  return `${calendar.map(foldLine).join('\r\n')}\r\n`;
}

/**
 * An RFC 5545 calendar file for one booking (pure). Folded, CRLF-terminated, UTF-8. Invitee
 * text is escaped and capped; names can't inject lines or parameters.
 */
export function buildIcs(input: IcsInput): string {
  return calendarOf(input.method, veventLines(input));
}
