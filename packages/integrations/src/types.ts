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
  /** Phase 9 M7: set on time the owner blocked (`extendedProperties.private.schedulerBlockId`). */
  blockId: string | null;
}

export interface ListEventsPage {
  events: ExternalBusyEvent[];
  nextPageToken: string | null;
  /** Only on the last page, and only when Google returns one (Phase 9 may use it). */
  nextSyncToken: string | null;
}

/**
 * Phase 9: one entry of an incremental delta. `removed` covers cancelled events and events that
 * can never block time (working location, unusable times): any busy block for them goes.
 */
export type ExternalEventChange =
  | {
      type: 'upsert';
      event: ExternalBusyEvent;
      /** `extendedProperties.private.schedulerVersion` on events we wrote, else null. */
      bookingVersion: number | null;
    }
  | { type: 'removed'; externalEventId: string };

export interface ListChangesPage {
  changes: ExternalEventChange[];
  nextPageToken: string | null;
  /** Only on the last page: the token for the next delta. */
  nextSyncToken: string | null;
}

export interface ListChangesQuery {
  syncToken: string;
  pageToken?: string | undefined;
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
  /**
   * Phase 13 M5: a recurring series' event (D6): its id derives from the series and it carries
   * the rule (`RRULE:…`, `EXDATE;TZID=…`). `bookingId` is then the series' first date.
   */
  seriesId?: string | undefined;
  recurrence?: readonly string[] | undefined;
}

/** Phase 9 M7 (decision D3): owner-blocked time, written as a busy event on the destination. */
export interface CalendarBlockInput {
  /** Our id for the block; the Google event id derives from it (a retry cannot duplicate it). */
  blockId: string;
  summary: string;
  start: EpochMs;
  end: EpochMs;
  timeZone: IanaZone;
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
  /** Phase 9: the event's timed start/end as Google has it now (null for all-day/unparseable). */
  start: EpochMs | null;
  end: EpochMs | null;
  /** Phase 9: `extendedProperties.private.schedulerVersion`, the booking version last written. */
  bookingVersion: number | null;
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
/** Phase 9: a push channel to request (`events.watch`). */
export interface WatchRequest {
  /** UUID v4, unique per channel forever (never reused on renewal). */
  channelId: string;
  /** Echoed back in X-Goog-Channel-Token; only its sha256 is stored. */
  token: string;
  /** The https webhook URL Google posts to. */
  address: string;
  /** Asked for; Google may grant less, so use the returned `expiresAt`. */
  ttlSeconds: number;
}

export interface WatchChannel {
  resourceId: string;
  /** Epoch ms, as Google granted it. */
  expiresAt: number;
}

export interface ChannelRef {
  channelId: string;
  resourceId: string;
}

export interface CalendarProvider {
  listCalendars(auth: AccessTokenSource): Promise<ExternalCalendar[]>;
  listEventsPage(
    auth: AccessTokenSource,
    calendarId: string,
    query: ListEventsQuery,
  ): Promise<ListEventsPage>;
  /**
   * Phase 9: one page of the changes since `syncToken` (same expansion parameters as
   * `listEventsPage`). Throws `ProviderSyncTokenExpiredError` when Google rejects the token.
   */
  listEventChanges(
    auth: AccessTokenSource,
    calendarId: string,
    query: ListChangesQuery,
  ): Promise<ListChangesPage>;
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
  /**
   * Phase 9 M7: an opaque, private, attendee-free event tagged `schedulerBlock=true`. Throws
   * `ProviderConflictError` when the block's event already exists (a retried request).
   */
  createBlockEvent(
    auth: AccessTokenSource,
    calendarId: string,
    input: CalendarBlockInput,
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
  /** Phase 9: start push notifications for a calendar's events. */
  watchEvents(
    auth: AccessTokenSource,
    calendarId: string,
    request: WatchRequest,
  ): Promise<WatchChannel>;
  /** 404/410 count as already stopped. */
  stopChannel(auth: AccessTokenSource, channel: ChannelRef): Promise<void>;
  /** Fallback for events written before deterministic ids (includes cancelled ones). */
  findEventByBookingId(
    auth: AccessTokenSource,
    calendarId: string,
    bookingId: string,
  ): Promise<ExternalEventRef | null>;
}
