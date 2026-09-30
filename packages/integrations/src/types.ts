import type { EpochMs, IanaZone, Interval } from '@scheduler/scheduling';

import type { ProviderError } from './errors';

/** Hands out a current access token; `forceRefresh` is used once when Google answers 401. */
export interface AccessTokenSource {
  getAccessToken(): Promise<string>;
  forceRefresh(): Promise<string>;
}

export type CalendarAccessRole = 'freeBusyReader' | 'reader' | 'writer' | 'owner';

export interface ExternalCalendar {
  externalId: string;
  name: string;
  color: string | null;
  timeZone: IanaZone;
  isPrimary: boolean;
  accessRole: CalendarAccessRole;
}

export type SelfResponse = 'accepted' | 'declined' | 'tentative' | 'needsAction';

/** One event instance as busy time (recurring events arrive expanded: `singleEvents=true`). */
export interface ExternalBusyEvent {
  externalEventId: string;
  start: EpochMs;
  end: EpochMs;
  transparency: 'opaque' | 'transparent';
  isAllDay: boolean;
  selfResponse: SelfResponse | null;
  /** Set on events we wrote (`extendedProperties.private.schedulerBookingId`). */
  bookingId: string | null;
}

export interface ListEventsPage {
  events: ExternalBusyEvent[];
  nextPageToken: string | null;
  /** Only on the last page, and only when Google returns one (Phase 9 may use it). */
  nextSyncToken: string | null;
}

export interface ListEventsQuery {
  timeMin: EpochMs;
  timeMax: EpochMs;
  pageToken?: string | undefined;
  /** Phase 9 needs the same parameters as its incremental calls; cancelled events are dropped either way. */
  showDeleted?: boolean | undefined;
}

export type SendUpdates = 'all' | 'none';

export interface CalendarEventInput {
  bookingId: string;
  version: number;
  summary: string;
  description: string;
  start: EpochMs;
  end: EpochMs;
  timeZone: IanaZone;
  attendees: { email: string; displayName?: string | undefined }[];
  /** Resolved text (M6 `resolveLocation`), or null. */
  location: string | null;
  conference: 'google_meet' | null;
  sendUpdates: SendUpdates;
}

export type ConferenceStatus = 'none' | 'pending' | 'success' | 'failure';

export interface ExternalEventRef {
  externalEventId: string;
  htmlLink: string;
  status: 'confirmed' | 'cancelled';
  meetingUrl: string | null;
  conferenceStatus: ConferenceStatus;
  /** `extendedProperties.private.schedulerHash`: what we last wrote (skip identical updates). */
  contentHash: string | null;
}

export interface UpdateEventOptions {
  /** Ask Google for a Meet link (only when the event has no conference yet). */
  addConference?: boolean | undefined;
}

export interface FreeBusyResult {
  busy: Map<string, Interval[]>;
  /** Calendars Google could not answer for; the others are still in `busy`. */
  failed: Map<string, ProviderError>;
}

/** A calendar backend (Google today). Stateless: tokens come in through `AccessTokenSource`. */
export interface CalendarProvider {
  listCalendars(auth: AccessTokenSource): Promise<ExternalCalendar[]>;
  listEventsPage(
    auth: AccessTokenSource,
    calendarId: string,
    query: ListEventsQuery,
  ): Promise<ListEventsPage>;
  freeBusy(
    auth: AccessTokenSource,
    calendarIds: readonly string[],
    range: Interval,
  ): Promise<FreeBusyResult>;
  createEvent(
    auth: AccessTokenSource,
    calendarId: string,
    input: CalendarEventInput,
  ): Promise<ExternalEventRef>;
  updateEvent(
    auth: AccessTokenSource,
    calendarId: string,
    externalEventId: string,
    input: CalendarEventInput,
    options?: UpdateEventOptions,
  ): Promise<ExternalEventRef>;
  getEvent(
    auth: AccessTokenSource,
    calendarId: string,
    externalEventId: string,
  ): Promise<ExternalEventRef | null>;
  /** 404/410 count as done. */
  cancelEvent(
    auth: AccessTokenSource,
    calendarId: string,
    externalEventId: string,
    sendUpdates: SendUpdates,
  ): Promise<void>;
  /** Fallback for events written before deterministic ids (includes cancelled ones). */
  findEventByBookingId(
    auth: AccessTokenSource,
    calendarId: string,
    bookingId: string,
  ): Promise<ExternalEventRef | null>;
}
