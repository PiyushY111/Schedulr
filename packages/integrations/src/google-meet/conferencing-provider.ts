import type { GoogleEvent } from '../google-calendar/schemas';
import type { ConferenceStatus } from '../types';

export interface GoogleConferenceCreateRequest {
  createRequest: { requestId: string; conferenceSolutionKey: { type: 'hangoutsMeet' } };
}

/**
 * Google Meet rides on the calendar event (`conferenceData`, `conferenceDataVersion=1`).
 * The request id is stable per booking version, so a retried write never makes a second Meet.
 */
export const googleMeet = {
  kind: 'google_meet' as const,

  createRequest: (bookingId: string, version: number): GoogleConferenceCreateRequest => ({
    createRequest: {
      requestId: `${bookingId}-v${String(version)}`,
      conferenceSolutionKey: { type: 'hangoutsMeet' },
    },
  }),

  status(event: GoogleEvent): ConferenceStatus {
    const data = event.conferenceData;
    if (data === undefined) return 'none';
    if (data.entryPoints?.some((entry) => entry.entryPointType === 'video')) return 'success';
    const code = data.createRequest?.status?.statusCode;
    return code === 'success' || code === 'failure'
      ? code
      : code === 'pending'
        ? 'pending'
        : 'none';
  },

  /** The video join URL, once Google has created the conference. */
  extractJoinUrl(event: GoogleEvent): string | null {
    const video = event.conferenceData?.entryPoints?.find(
      (entry) => entry.entryPointType === 'video',
    );
    return video?.uri ?? event.hangoutLink ?? null;
  },
};

export type ConferencingProvider = typeof googleMeet;
