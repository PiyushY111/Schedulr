import type { PublicBotCheck } from '../booking/bot-check';
import type { PublicQuestion } from '../booking/question-types';

import type { EventSettings } from './event-settings';
import type { PublicVacation } from './vacations';

/** Only what visitors may see; mappers build these field by field (never spread rows). */
export interface PublicHost {
  username: string;
  name: string;
  bio: string | null;
  avatarUrl: string | null;
  timeZone: string;
}

export interface PublicEventSummary {
  slug: string;
  title: string;
  description: string | null;
  durations: number[];
  defaultDuration: number;
  color: string;
  /** Kinds only: addresses and phone numbers are shared after booking. */
  locationKinds: string[];
}

/** `GET /public/:username` */
export interface PublicProfilePage extends PublicHost {
  events: PublicEventSummary[];
  /** Phase 9 M6: set while today (owner-local) is inside a vacation; the page shows a banner. */
  vacation: PublicVacation | null;
}

/**
 * Phase 12 `GET /public/:username/:eventSlug/attendees?startUtc=`: who already joined that
 * session (first names only), for events that show their attendees.
 */
export interface PublicSessionAttendees {
  firstNames: string[];
}

/**
 * Phase 12 M5 `GET /public/:username[/:eventSlug]/meta.json`: what the edge puts in `<head>` for
 * link previews. Secret, missing and inactive events get generic text, no image and `noindex`.
 */
export interface ShareMeta {
  title: string;
  description: string;
  image: string | null;
  url: string;
  noindex: boolean;
}

/** `GET /public/:username/:eventSlug`: everything the booking page needs. */
export interface PublicEventPage {
  host: PublicHost;
  event: PublicEventSummary & {
    questions: PublicQuestion[];
    allowGuests: boolean;
    maxGuests: number;
    timeZone: EventSettings['timeZone'];
    minNoticeMin: number;
    window: EventSettings['window'];
    redirectUrl: string | null;
    /** Phase 12: a group event's seats per session; null for one-on-one. */
    seats: EventSettings['seats'];
    /** Phase 12 M2: bookings are requests the host confirms. */
    requiresApproval: boolean;
    /** Phase 13 M5: whether (and how) the invitee may book a series. */
    recurring: EventSettings['recurring'];
    /** Phase 13 M6: full times (and days) can be waited for. */
    waitlist: boolean;
  };
  /** Phase 9 M6: set while today (owner-local) is inside a vacation; the page shows a banner. */
  vacation: PublicVacation | null;
  /** Phase 8 M2: present (non-null) when the API wants the booking form's bot checks. */
  botCheck?: PublicBotCheck | null;
}
