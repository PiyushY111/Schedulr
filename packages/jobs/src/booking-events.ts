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
  /** Phase 10 M3: the owner changed where the meeting happens (same time). */
  'booking.location-updated',
  /** Phase 10 M3: an attendee was marked (or unmarked) as a no-show; Phase 14 workflows hook in. */
  'booking.no-show',
  /** Phase 12: someone joined an existing group session (the first joiner is `booking.created`). */
  'booking.attendee-added',
  /** Phase 12: one attendee gave up their seat (the session goes on unless it was the last). */
  'booking.attendee-cancelled',
  /** Phase 12: one attendee moved to another session of the same event. */
  'booking.attendee-moved',
  /** Phase 12 M2: a request waits for the owner's approval (no calendar event, no reminders). */
  'booking.requested',
  /** Phase 12 M2: the owner declined a request, or nobody answered in time. */
  'booking.declined',
  /** Phase 13 M3: a round-robin booking moved to another host (same time). */
  'booking.reassigned',
  /** Phase 13 M5: a recurring series was booked (every date at once; `bookingId`: the first). */
  'booking.series-created',
  /** Phase 13 M5: several dates of a series were cancelled at once ("all future"). */
  'booking.series-cancelled',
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
  'booking.cancelled': z.strictObject({
    ...base,
    cancelledBy: z.enum(['owner', 'invitee']),
    /**
     * Phase 10 M3 (D2): the owner cancelled to ask for a new time. `link` is the encrypted
     * RESCHEDULE_REQUEST token (AAD `booking:{bookingId}:reschedule`); the invitee gets the
     * request email instead of the plain cancellation.
     */
    rescheduleRequest: z
      .strictObject({ link: z.string().min(1), message: z.string().max(1000).optional() })
      .optional(),
  }),
  'booking.calendar-restore': z.strictObject({ ...base, requestedAt: z.int().nonnegative() }),
  /** `notify`: email the invitee and guests ("details updated"); the calendar is always updated. */
  'booking.location-updated': z.strictObject({ ...base, notify: z.boolean() }),
  'booking.no-show': z.strictObject({ ...base, attendeeEmail: z.email(), noShow: z.boolean() }),
  /** `links`: the joiner's own manage and .ics links (AAD `booking:{bookingId}:manage|ics`). */
  'booking.attendee-added': z.strictObject({
    ...base,
    attendeeId: z.uuid(),
    links: encryptedLinksSchema.optional(),
  }),
  /** `sessionCancelled`: it was the last seat taken, so the session itself is cancelled (D2). */
  'booking.attendee-cancelled': z.strictObject({
    ...base,
    attendeeId: z.uuid(),
    cancelledBy: z.enum(['owner', 'invitee']),
    sessionCancelled: z.boolean(),
  }),
  /**
   * Phase 12 M2. `links`: the invitee's manage/.ics links (manage withdraws the request);
   * `approve` / `decline`: the owner's one-click tokens, encrypted with AAD
   * `booking:{bookingId}:approve|decline`. `attendeeId`: a group attendee's request.
   */
  'booking.requested': z.strictObject({
    ...base,
    attendeeId: z.uuid().optional(),
    links: encryptedLinksSchema.optional(),
    approve: z.string().min(1),
    decline: z.string().min(1),
    expiresAt: z.int().nonnegative(),
  }),
  /** Phase 12 M2: `message`: the owner's note with a decline. */
  'booking.declined': z.strictObject({
    ...base,
    attendeeId: z.uuid().optional(),
    reason: z.enum(['DECLINED', 'EXPIRED']),
    message: z.string().max(1000).optional(),
  }),
  /** `bookingId`: the session joined; the one left is `previousBookingId` at `previousVersion`. */
  'booking.attendee-moved': z.strictObject({
    ...base,
    attendeeId: z.uuid(),
    previousBookingId: z.uuid(),
    previousVersion: z.int().min(1),
    previousSessionCancelled: z.boolean(),
    links: encryptedLinksSchema.optional(),
  }),
  /**
   * Phase 13 M3: `hostId` is the new host. The old host's Google event is cancelled (when they
   * had a destination calendar) and they hear about it; the new host gets the event and a
   * confirmation; the invitee is told the details changed.
   */
  'booking.reassigned': z.strictObject({
    ...base,
    previousHostId: z.uuid(),
    previousHostEmail: z.email(),
    previousHostName: z.string().min(1).max(80),
    previousHasDestination: z.boolean(),
  }),
  /**
   * Phase 13 M5: `bookingId` is the first date (its links go to the invitee); `bookingIds` every
   * date in order. One recurring calendar event, one confirmation, reminders per date.
   */
  'booking.series-created': z.strictObject({
    ...base,
    seriesId: z.uuid(),
    bookingIds: z.array(z.uuid()).min(2).max(24),
    links: encryptedLinksSchema.optional(),
  }),
  /** Phase 13 M5: `bookingId` is the first date cancelled; `bookingIds` all of them, in order. */
  'booking.series-cancelled': z.strictObject({
    ...base,
    seriesId: z.uuid(),
    bookingIds: z.array(z.uuid()).min(1).max(24),
    cancelledBy: z.enum(['owner', 'invitee']),
  }),
} as const satisfies Record<BookingEventType, z.ZodType>;

export type BookingEventPayload<T extends BookingEventType> = z.infer<
  (typeof bookingEventPayloadSchemas)[T]
>;

export const isBookingEventType = (type: string): type is BookingEventType =>
  (BOOKING_EVENT_TYPES as readonly string[]).includes(type);

// --- side-effect jobs -------------------------------------------------------------------------

export const BOOKING_EMAIL_KINDS = [
  'confirmation',
  'rescheduled',
  'cancelled',
  /** Phase 10 M3: the owner asked the invitee to pick a new time (instead of `cancelled`). */
  'reschedule-requested',
  /** Phase 10 M3: the location changed, the time did not. */
  'details-updated',
  /**
   * Phase 13 M3: owner audience, a round-robin booking changed hosts — the new host gets the
   * confirmation, the old one "moved to …" (by `to`: the view's host is the new one).
   */
  'reassigned',
  /** Phase 12 M2: to the invitee — the request was sent and waits for the host. */
  'request-received',
  /** Phase 12 M2: to the owner — approve or decline (one-click links). */
  'approval-requested',
  /** Phase 12 M2: to the invitee — the host declined, or the request expired. */
  'request-declined',
] as const;
export type BookingEmailKind = (typeof BOOKING_EMAIL_KINDS)[number];
/** Phase 12: `attendee` is one person of a group session (with `attendeeId`). */
export const BOOKING_EMAIL_AUDIENCES = ['invitee', 'owner', 'guest', 'attendee'] as const;
export type BookingEmailAudience = (typeof BOOKING_EMAIL_AUDIENCES)[number];

/** One email about one booking version to one person. Links are ciphertexts (see above). */
export const bookingEmailSchema = z.strictObject({
  bookingId: z.uuid(),
  version: z.int().min(1),
  kind: z.enum(BOOKING_EMAIL_KINDS),
  audience: z.enum(BOOKING_EMAIL_AUDIENCES),
  to: z.email(),
  links: encryptedLinksSchema
    .partial()
    .extend({
      reschedule: z.string().min(1).optional(),
      /** Phase 12 M2: the owner's approve / decline tokens (approval-requested only). */
      approve: z.string().min(1).optional(),
      decline: z.string().min(1).optional(),
    })
    .optional(),
  /** Phase 10 M3: the owner's note with a reschedule request. */
  message: z.string().max(1000).optional(),
  /** Phase 10 M3: "Resend confirmation" number n (its own job and dedupe key). */
  resend: z.int().min(1).optional(),
  /**
   * Phase 12: the group attendee the email is about (audience `attendee`: to them; `owner`: the
   * owner hears about this one person). The email shows only this attendee.
   */
  attendeeId: z.uuid().optional(),
  /** Phase 12: the email is about the session this attendee left (their own cancellation). */
  previousBookingId: z.uuid().optional(),
  /** Phase 12 M2 request-declined: nobody answered in time (else the host declined). */
  expired: z.boolean().optional(),
  /**
   * Phase 13 M2: audience `owner`, to a collective booking's co-host (not the organizer): the
   * email is written for them (their name, zone and time format).
   */
  hostUserId: z.uuid().optional(),
  /** Phase 13 M3 `reassigned`: the old host's name, for their "moved to …" email. */
  previousHostName: z.string().min(1).max(80).optional(),
  /**
   * Phase 13 M5: the email is about these dates of a series (a booked series' confirmation, or
   * the dates an "all future" cancellation took away); they are listed in it.
   */
  seriesBookingIds: z.array(z.uuid()).min(1).max(24).optional(),
});
export type BookingEmailPayload = z.infer<typeof bookingEmailSchema>;

/** BullMQ refuses `:` in custom job ids. */
const jobId = (...parts: (string | number)[]) => parts.join('_');

export const bookingJobIds = {
  email: ({
    kind,
    audience,
    bookingId,
    version,
    to,
    resend,
    attendeeId,
    hostUserId,
  }: BookingEmailPayload) =>
    jobId(
      'mail',
      kind,
      audience,
      bookingId,
      `v${String(version)}`,
      audience === 'guest' ? to.replace(/[^\w.-]/g, '-') : '',
      ...(resend === undefined ? [] : [`r${String(resend)}`]),
      ...(attendeeId === undefined ? [] : [`a${attendeeId}`]),
      ...(hostUserId === undefined ? [] : [`h${hostUserId}`]),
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
