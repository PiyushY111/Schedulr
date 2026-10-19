import type {
  BookingEmailPayload,
  CalendarWriteSnapshot,
  CancelEventPayload,
} from '@scheduler/jobs';

/** Where fan-out jobs go (queues in production, recorders in tests). Job ids dedupe re-sends. */
export interface EffectSinks {
  /** `restoreRequestedAt`: an owner-requested re-write of the same version (Phase 9 M3). */
  upsertCalendar(
    snapshot: CalendarWriteSnapshot,
    options?: { restoreRequestedAt: number },
  ): Promise<unknown>;
  cancelCalendar(payload: CancelEventPayload): Promise<unknown>;
  email(payload: BookingEmailPayload): Promise<unknown>;
  invalidate(hostId: string, eventId: string): Promise<unknown>;
  /** Phase 7 M7: schedule, move or remove the booking's reminders. */
  reminders(effect: ReminderEffect): Promise<unknown>;
  /** Phase 10 M4: a browser push to the owner (the sink checks their preferences). */
  push?(payload: {
    userId: string;
    kind: 'created' | 'rescheduled' | 'cancelled';
    bookingId: string;
  }): Promise<unknown>;
  /** Phase 13 M6: a time of the event freed up — offer it to its waitlist. */
  waitlist?(offer: { eventTypeId: string; slotStartUtc: number }): Promise<unknown>;
}

export type ReminderEffect =
  | { action: 'schedule'; bookingId: string }
  | { action: 'reschedule'; previousBookingId: string; bookingId: string }
  | { action: 'cancel'; bookingId: string };
