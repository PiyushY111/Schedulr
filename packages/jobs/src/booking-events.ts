import { z } from 'zod';

/**
 * Booking domain events (Phase 6 outbox, decision D1). Written in the booking transaction as
 * `DomainEvent` rows; the worker's relay fans each out to side-effect jobs.
 */
export const BOOKING_EVENT_TYPES = ['booking.created', 'booking.rescheduled', 'booking.cancelled'] as const;
export type BookingEventType = (typeof BOOKING_EVENT_TYPES)[number];

const base = {
  /** The booking row the event is about (for a reschedule: the new row). */
  bookingId: z.uuid(),
  hostId: z.uuid(),
  /** The booking's version = ICS SEQUENCE + 1 = the calendar write version (Phase 5 D6). */
  version: z.int().min(1),
};

export const bookingEventPayloadSchemas = {
  'booking.created': z.strictObject(base),
  'booking.rescheduled': z.strictObject({ ...base, previousBookingId: z.uuid() }),
  'booking.cancelled': z.strictObject({ ...base, cancelledBy: z.enum(['owner', 'invitee']) }),
} as const satisfies Record<BookingEventType, z.ZodType>;

export type BookingEventPayload<T extends BookingEventType> = z.infer<(typeof bookingEventPayloadSchemas)[T]>;

export const isBookingEventType = (type: string): type is BookingEventType =>
  (BOOKING_EVENT_TYPES as readonly string[]).includes(type);
