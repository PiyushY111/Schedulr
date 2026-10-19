import { toIsoUtc } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type { BookingConfirmation, BookingLocationView } from '@scheduler/shared';

import type { LocationSnapshot, StoredConfirmation } from './booking.repository';

export interface BookingLinks {
  webUrl: string;
  apiUrl: string;
}

export const manageUrlOf = ({ webUrl }: BookingLinks, token: string) => `${webUrl}/manage/${token}`;

export const icsUrlOf = ({ apiUrl }: BookingLinks, uid: string, token: string) =>
  `${apiUrl}/api/v1/public/bookings/${uid}/ics?token=${token}`;

/** The invitee's view of the location (a Meet link arrives later, from the calendar writer). */
export function locationViewOf(
  snapshot: LocationSnapshot,
  hostName: string,
  meetingUrl: string | null = null,
): BookingLocationView {
  const { kind, label, text, href } = resolveLocation(
    snapshot.location,
    {
      inviteePhone: snapshot.inviteePhone,
      hostName,
      meetingUrl,
      meetStatus:
        snapshot.location?.kind === 'google_meet' && meetingUrl === null ? 'pending' : undefined,
    },
    'invitee',
  );
  return { kind, label, text, href };
}

export function confirmationOf(
  stored: StoredConfirmation,
  links: { manageUrl: string | null; icsUrl: string | null },
): BookingConfirmation {
  return {
    uid: stored.uid,
    status: stored.status,
    startUtc: toIsoUtc(stored.start),
    endUtc: toIsoUtc(stored.end),
    timeZone: stored.inviteeTimeZone,
    title: stored.title,
    location: locationViewOf(stored.location, stored.hostName),
    ...links,
    redirectUrl: stored.redirectUrl,
    ...(stored.series === null
      ? {}
      : {
          series: {
            freq: stored.series.freq,
            occurrences: stored.series.occurrences.map(({ start, end }) => ({
              startUtc: toIsoUtc(start),
              endUtc: toIsoUtc(end),
            })),
          },
        }),
  };
}
