import type { EpochMs } from '@scheduler/scheduling';

import { buildIcs } from './build-ics';
import type { IcsPerson } from './build-ics';

/** The booking fields a calendar file is made from (API download and email attachment). */
export interface BookingIcsSource {
  uid: string;
  icsUid: string;
  icsSequence: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED';
  start: EpochMs;
  end: EpochMs;
  title: string;
  hostName: string;
  invitee: IcsPerson;
  guests: readonly IcsPerson[];
  /** Resolved location text (resolveLocation). */
  locationText: string | null;
  meetingUrl: string | null;
}

export interface BookingIcsOptions {
  /** Sender shown as ORGANIZER (a no-reply address unless the owner opts in). */
  organizerEmail: string;
  /** For `UID:{icsUid}@{host}` and the booking URL. */
  apiHost: string;
  webUrl: string;
  /** Added to DESCRIPTION for the invitee's own copy; guests get none (decision D7). */
  manageUrl?: string | null;
  now: EpochMs;
}

/** `METHOD:CANCEL` once cancelled; otherwise a REQUEST that replaces older copies (same UID). */
export function bookingIcs(source: BookingIcsSource, options: BookingIcsOptions): string {
  const cancelled = source.status === 'CANCELLED';
  const location = source.meetingUrl ?? source.locationText;
  const description = [
    options.manageUrl ? `Reschedule or cancel: ${options.manageUrl}` : null,
    source.meetingUrl && source.locationText !== source.meetingUrl
      ? `Join: ${source.meetingUrl}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
  return buildIcs({
    method: cancelled ? 'CANCEL' : 'REQUEST',
    uid: source.icsUid.includes('@') ? source.icsUid : `${source.icsUid}@${options.apiHost}`,
    sequence: source.icsSequence,
    dtstamp: options.now,
    start: source.start,
    end: source.end,
    summary: `${source.title} — ${source.invitee.name} & ${source.hostName}`,
    description,
    location,
    url: `${options.webUrl}/booking/${source.uid}`,
    organizer: { name: source.hostName, email: options.organizerEmail },
    attendees: [source.invitee, ...source.guests],
    status: cancelled ? 'CANCELLED' : 'CONFIRMED',
  });
}
