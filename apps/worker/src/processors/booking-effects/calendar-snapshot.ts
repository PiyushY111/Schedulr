import type { CalendarWriteSnapshot } from '@scheduler/jobs';
import { resolveLocation } from '@scheduler/shared';

import type { EffectsView } from './repository';

/**
 * Phase 12: a group session's event is titled by the event alone; the owner sees who joined in
 * the description, and attendees are invited (and so see each other) only when the event shows
 * its attendees.
 */
function groupSnapshotOf(view: EffectsView, seatLimit: number) {
  const names = view.attendees.map(({ name, email }) => `${name} <${email}>`);
  return {
    summary: view.title.slice(0, 1024),
    description: [
      'Booked with Schedulr.',
      `Group session: ${String(view.attendees.length)} of ${String(seatLimit)} seats taken.`,
      ...names,
    ]
      .join('\n')
      .slice(0, 8192),
    attendees: view.showAttendees
      ? view.attendees.map(({ name, email }) => ({ email, displayName: name.slice(0, 200) }))
      : [],
  };
}

/** The Google event for a booking version (same event for the whole reschedule chain). */
export function calendarSnapshotOf(view: EffectsView, version: number): CalendarWriteSnapshot {
  const [invitee, ...others] = view.attendees;
  const answers = view.answers.map((answer) => `${answer.labelSnapshot}: ${String(answer.value)}`);
  const group = view.seatLimit === null ? null : groupSnapshotOf(view, view.seatLimit);
  const where = resolveLocation(
    view.location.location,
    { inviteePhone: view.location.inviteePhone, hostName: view.hostName },
    'host',
  );
  return {
    bookingId: view.rootBookingId,
    version,
    userId: view.hostId,
    event: {
      summary: `${view.title} with ${invitee?.name ?? 'invitee'}`.slice(0, 1024),
      description: [
        'Booked with Schedulr.',
        invitee ? `Invitee: ${invitee.name} <${invitee.email}>` : '',
        ...answers,
      ]
        .filter((line) => line !== '')
        .join('\n')
        .slice(0, 8192),
      ...group,
      start: view.start,
      end: view.end,
      timeZone: view.hostTimeZone,
      // Phase 13 M2 (D3): one event on the organizer's calendar; co-hosts are invited to it, so
      // it reaches their own calendars through Google.
      attendees:
        group?.attendees ??
        [invitee, ...others, ...view.coHosts]
          .filter((attendee) => attendee !== undefined)
          .map(({ name, email }) => ({ email, displayName: name.slice(0, 200) })),
      location: view.location.location?.kind === 'google_meet' ? null : where.text.slice(0, 1024),
      conference: view.location.location?.kind === 'google_meet' ? 'google_meet' : null,
    },
  };
}
