/** Where the owner's bookings are written, and how to reach it. */
export interface Destination {
  calendarExternalId: string;
  connectionId: string;
  connectionStatus: 'ACTIVE' | 'NEEDS_RECONNECT';
  /** `UserCalendarSettings.googleSendsInvites` (decision D7: off by default). */
  googleSendsInvites: boolean;
}

export interface DestinationResolver {
  resolve(userId: string): Promise<Destination | null>;
}

export interface WriteResult {
  bookingId: string;
  /** Phase 13 M5: the write was a series' event (recorded on the series). */
  seriesId?: string | undefined;
  version: number;
  externalEventId: string;
  calendarExternalId: string;
  htmlLink: string;
  meetingUrl: string | null;
  conferenceStatus: 'none' | 'pending' | 'success' | 'failure';
}

/**
 * Receives the outcome of every write. Phase 5 logs it (and the CLI prints the job result);
 * Phase 6 stores it on the booking, only for versions ≥ the stored one (decision D6).
 */
export interface WriteResultSink {
  recorded(result: WriteResult): Promise<void>;
  failed(failure: {
    bookingId: string;
    seriesId?: string | undefined;
    version: number;
    error: string;
  }): Promise<void>;
}
