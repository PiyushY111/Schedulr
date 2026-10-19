import { UnrecoverableError } from 'bullmq';

import {
  calendarEventIdFor,
  ConnectionMissingError,
  eventContentHash,
  ProviderConflictError,
} from '@scheduler/integrations';
import type {
  AccessTokenSource,
  CalendarEventInput,
  CalendarProvider,
  ExternalEventRef,
  SendUpdates,
  TokenManager,
} from '@scheduler/integrations';
import type {
  CalendarWriteSnapshot,
  CancelEventPayload,
  EnsureMeetLinkPayload,
} from '@scheduler/jobs';
import { parseZone } from '@scheduler/scheduling';

import type { Destination, DestinationResolver, WriteResult, WriteResultSink } from './ports';

export interface CalendarWriterDeps {
  provider: CalendarProvider;
  tokens: TokenManager;
  destinations: DestinationResolver;
  sink: WriteResultSink;
  /** Queues the Meet poll when Google is still creating the conference. */
  pollMeet: (payload: EnsureMeetLinkPayload) => Promise<void>;
}

/** Thrown (retryable) while Google is still creating the Meet link. */
export class MeetPendingError extends Error {
  constructor() {
    super('The Google Meet link is still being created');
    this.name = 'MeetPendingError';
  }
}

/**
 * Nothing to send: the event is live, carries our hash for this content, and (Phase 9) still sits
 * at our times. Someone moving it in Google keeps our private hash, so the times are compared too.
 */
export function isUpToDate(existing: ExternalEventRef, input: CalendarEventInput): boolean {
  if (existing.status !== 'confirmed' || existing.contentHash !== eventContentHash(input))
    return false;
  if (existing.start === null || existing.end === null) return true;
  return existing.start === input.start && existing.end === input.end;
}

const sendUpdatesFor = (destination: Destination): SendUpdates =>
  destination.googleSendsInvites ? 'all' : 'none';

/** Which booking (or Phase 13 M5 series) a failed write is recorded on. */
const failureKey = ({
  bookingId,
  seriesId,
}: {
  bookingId: string;
  seriesId?: string | undefined;
}) => (seriesId === undefined ? { bookingId } : { bookingId, seriesId });

/**
 * Makes the Google event match a booking snapshot, idempotently: the event id is derived from
 * the booking, identical snapshots send no PATCH (content hash), a cancelled event is revived
 * (Google never lets an id be inserted twice), and a lost insert response is recovered via 409.
 */
export function createCalendarWriter({
  provider,
  tokens,
  destinations,
  sink,
  pollMeet,
}: CalendarWriterDeps) {
  async function destinationFor(
    key: { bookingId: string; seriesId?: string | undefined },
    version: number,
    userId: string,
  ) {
    const destination = await destinations.resolve(userId);
    if (destination?.connectionStatus !== 'ACTIVE') {
      await sink.failed({ ...failureKey(key), version, error: 'no_destination' });
      throw new UnrecoverableError('no_destination');
    }
    return destination;
  }

  async function findExisting(
    auth: AccessTokenSource,
    calendarId: string,
    snapshot: CalendarWriteSnapshot,
  ) {
    const byId = await provider.getEvent(auth, calendarId, calendarEventIdFor(snapshot));
    if (byId !== null || snapshot.legacy !== true) return byId;
    return provider.findEventByBookingId(auth, calendarId, snapshot.bookingId);
  }

  async function write(
    auth: AccessTokenSource,
    calendarId: string,
    input: CalendarEventInput,
    snapshot: CalendarWriteSnapshot,
  ) {
    const wantsMeet = input.conference === 'google_meet';
    const update = (existing: ExternalEventRef) =>
      provider.updateEvent(auth, calendarId, existing.externalEventId, input, {
        addConference: wantsMeet && existing.conferenceStatus === 'none',
      });

    const existing = await findExisting(auth, calendarId, snapshot);
    if (existing === null) {
      try {
        return await provider.createEvent(auth, calendarId, input);
      } catch (error) {
        // A concurrent job, or our own earlier attempt whose response was lost, created it.
        if (!(error instanceof ProviderConflictError)) throw error;
        const created = await provider.getEvent(auth, calendarId, calendarEventIdFor(snapshot));
        if (created === null) throw error;
        return isUpToDate(created, input) ? created : update(created);
      }
    }
    return isUpToDate(existing, input) ? existing : update(existing);
  }

  /** The connection was deleted mid-write (disconnect): stop for good, and say why. */
  async function recordingGone<T>(
    key: { bookingId: string; seriesId?: string | undefined },
    version: number,
    work: () => Promise<T>,
  ) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ConnectionMissingError)) throw error;
      await sink.failed({ ...failureKey(key), version, error: 'no_destination' });
      throw new UnrecoverableError('no_destination');
    }
  }

  const operations = {
    async upsert(snapshot: CalendarWriteSnapshot): Promise<WriteResult> {
      const { bookingId, seriesId, version, userId } = snapshot;
      const destination = await destinationFor(snapshot, version, userId);
      const auth = tokens.forConnection(destination.connectionId);
      const input: CalendarEventInput = {
        ...snapshot.event,
        bookingId,
        seriesId,
        version,
        timeZone: parseZone(snapshot.event.timeZone),
        sendUpdates: sendUpdatesFor(destination),
      };
      const ref = await write(auth, destination.calendarExternalId, input, snapshot);
      if (ref.conferenceStatus === 'pending') {
        await pollMeet({
          bookingId,
          ...(seriesId === undefined ? {} : { seriesId }),
          version,
          userId,
          calendarExternalId: destination.calendarExternalId,
          externalEventId: ref.externalEventId,
        });
      }
      const result: WriteResult = {
        bookingId,
        seriesId,
        version,
        externalEventId: ref.externalEventId,
        calendarExternalId: destination.calendarExternalId,
        htmlLink: ref.htmlLink,
        meetingUrl: ref.meetingUrl,
        conferenceStatus: ref.conferenceStatus,
      };
      await sink.recorded(result);
      return result;
    },

    async cancel(payload: CancelEventPayload): Promise<{ cancelled: true }> {
      const { version, userId, sendUpdates } = payload;
      const destination = await destinationFor(payload, version, userId);
      const auth = tokens.forConnection(destination.connectionId);
      // 404/410 count as done inside the provider.
      await provider.cancelEvent(
        auth,
        destination.calendarExternalId,
        calendarEventIdFor(payload),
        sendUpdates ?? sendUpdatesFor(destination),
      );
      return { cancelled: true };
    },

    /** Pending → retry (backoff); success → record the link; failure → record none, stop. */
    async ensureMeetLink(payload: EnsureMeetLinkPayload): Promise<WriteResult | null> {
      const destination = await destinationFor(payload, payload.version, payload.userId);
      const ref = await provider.getEvent(
        tokens.forConnection(destination.connectionId),
        payload.calendarExternalId,
        payload.externalEventId,
      );
      if (ref === null) return null;
      if (ref.conferenceStatus === 'pending') throw new MeetPendingError();
      const result: WriteResult = {
        bookingId: payload.bookingId,
        seriesId: payload.seriesId,
        version: payload.version,
        externalEventId: ref.externalEventId,
        calendarExternalId: payload.calendarExternalId,
        htmlLink: ref.htmlLink,
        meetingUrl: ref.conferenceStatus === 'success' ? ref.meetingUrl : null,
        conferenceStatus: ref.conferenceStatus,
      };
      await sink.recorded(result);
      return result;
    },
  };

  return {
    upsert: (snapshot: CalendarWriteSnapshot) =>
      recordingGone(snapshot, snapshot.version, () => operations.upsert(snapshot)),
    cancel: (payload: CancelEventPayload) =>
      recordingGone(payload, payload.version, () => operations.cancel(payload)),
    ensureMeetLink: (payload: EnsureMeetLinkPayload) =>
      recordingGone(payload, payload.version, () => operations.ensureMeetLink(payload)),
  };
}

export type CalendarWriter = ReturnType<typeof createCalendarWriter>;
