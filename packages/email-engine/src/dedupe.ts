/**
 * Who a booking email is for: the invitee, the owner, or a guest (`guest:<email>`). Phase 12: one
 * group attendee (`attendee:<id>`), or the owner about one of them (`owner:<attendee id>`).
 * Phase 13: a collective co-host's own copy (`owner:h<user id>`); a round-robin host by address.
 */
export type DedupeAudience =
  'invitee' | 'owner' | `guest:${string}` | `attendee:${string}` | `owner:${string}`;

/**
 * Dedupe keys for booking emails (Phase 7 M1 conventions): the same key never sends twice.
 * Reminders use their deterministic reminder job id (M7); verify/reset have none (each request
 * carries a new token).
 */
export const bookingDedupeKey = {
  confirmed: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:confirmed:${audience}`,
  rescheduled: (bookingId: string, sequence: number, audience: DedupeAudience) =>
    `booking:${bookingId}:rescheduled:${String(sequence)}:${audience}`,
  cancelled: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:cancelled:${audience}`,
  /** Phase 10 M3: the owner asked the invitee to pick a new time (once per booking). */
  rescheduleRequested: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:reschedule-requested:${audience}`,
  /** Phase 12 M2: a request's "sent", "approve?" and "declined/expired" emails, once each. */
  requestReceived: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:request-received:${audience}`,
  approvalRequested: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:approval-requested:${audience}`,
  requestDeclined: (bookingId: string, audience: DedupeAudience) =>
    `booking:${bookingId}:request-declined:${audience}`,
  /** Phase 10 M3: a location change, once per ICS sequence. */
  detailsUpdated: (bookingId: string, sequence: number, audience: DedupeAudience) =>
    `booking:${bookingId}:details:${String(sequence)}:${audience}`,
  /** Phase 13 M3: a round-robin reassignment, once per ICS sequence and recipient. */
  reassigned: (bookingId: string, sequence: number, audience: DedupeAudience) =>
    `booking:${bookingId}:reassigned:${String(sequence)}:${audience}`,
  /** Phase 10 M3: the owner's n-th "Resend confirmation" (each resend is a new email). */
  resend: (bookingId: string, audience: DedupeAudience, n: number) =>
    `resend:${bookingId}:${audience}:${String(n)}`,
  /** Phase 9 M3: once per booking per reason (moved / deleted in Google), to the owner. */
  needsAttention: (bookingId: string, reason: string) =>
    `booking:${bookingId}:needs-attention:${reason}`,
};
