import { z } from 'zod';

/**
 * Booking domain events (Phase 6 outbox, decision D1). Written in the booking transaction as
 * `DomainEvent` rows; the worker's relay fans each out to side-effect jobs.
 */
export const BOOKING_EVENT_TYPES = [
  'booking.created',
  'booking.rescheduled',
  'booking.cancelled',
  /** Phase 9 M3: the owner kept a booking whose Google event was moved/deleted: write it back. */
  'booking.calendar-restore',
] as const;
export type BookingEventType = (typeof BOOKING_EVENT_TYPES)[number];

const base = {
  /** The booking row the event is about (for a reschedule: the new row). */
  bookingId: z.uuid(),
  hostId: z.uuid(),
  /** The booking's version = ICS SEQUENCE + 1 = the calendar write version (Phase 5 D6). */
  version: z.int().min(1),
};

/**
 * The new booking's one-time links, encrypted with the token cipher (AAD
 * `booking:{bookingId}:manage|ics`): the database keeps only token hashes, so this is how the
 * confirmation email gets them.
 */
export const encryptedLinksSchema = z.strictObject({
  manage: z.string().min(1),
  ics: z.string().min(1),
});
export type EncryptedLinks = z.infer<typeof encryptedLinksSchema>;

export const bookingEventPayloadSchemas = {
  'booking.created': z.strictObject({ ...base, links: encryptedLinksSchema.optional() }),
  'booking.rescheduled': z.strictObject({
    ...base,
    previousBookingId: z.uuid(),
    links: encryptedLinksSchema.optional(),
  }),
  'booking.cancelled': z.strictObject({ ...base, cancelledBy: z.enum(['owner', 'invitee']) }),
  'booking.calendar-restore': z.strictObject({ ...base, requestedAt: z.int().nonnegative() }),
} as const satisfies Record<BookingEventType, z.ZodType>;

export type BookingEventPayload<T extends BookingEventType> = z.infer<
  (typeof bookingEventPayloadSchemas)[T]
>;

export const isBookingEventType = (type: string): type is BookingEventType =>
  (BOOKING_EVENT_TYPES as readonly string[]).includes(type);

// --- side-effect jobs -------------------------------------------------------------------------

export const BOOKING_EMAIL_KINDS = ['confirmation', 'rescheduled', 'cancelled'] as const;
export type BookingEmailKind = (typeof BOOKING_EMAIL_KINDS)[number];
export const BOOKING_EMAIL_AUDIENCES = ['invitee', 'owner', 'guest'] as const;
export type BookingEmailAudience = (typeof BOOKING_EMAIL_AUDIENCES)[number];

/** One email about one booking version to one person. Links are ciphertexts (see above). */
export const bookingEmailSchema = z.strictObject({
  bookingId: z.uuid(),
  version: z.int().min(1),
  kind: z.enum(BOOKING_EMAIL_KINDS),
  audience: z.enum(BOOKING_EMAIL_AUDIENCES),
  to: z.email(),
  links: encryptedLinksSchema.partial().optional(),
});
export type BookingEmailPayload = z.infer<typeof bookingEmailSchema>;

/** BullMQ refuses `:` in custom job ids. */
const jobId = (...parts: (string | number)[]) => parts.join('_');

export const bookingJobIds = {
  email: ({ kind, audience, bookingId, version, to }: BookingEmailPayload) =>
    jobId(
      'mail',
      kind,
      audience,
      bookingId,
      `v${String(version)}`,
      audience === 'guest' ? to.replace(/[^\w.-]/g, '-') : '',
    ),
  invalidate: (hostId: string, eventId: string) => jobId('inv', hostId, eventId),
  /** Coalesces nudges: one queued relay run at a time. */
  relayNudge: 'relay-nudge',
};

/** ≈ 8 minutes of retries: long enough to wait for a Meet link (see the email processor). */
export const bookingEmailJobOptions = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: true,
} as const;
