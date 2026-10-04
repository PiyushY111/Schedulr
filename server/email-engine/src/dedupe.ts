/** Who a booking email is for: the invitee, the owner, or a guest (`guest:<email>`). */
export type DedupeAudience = 'invitee' | 'owner' | `guest:${string}`;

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
  /** Phase 9 M3: once per booking per reason (moved / deleted in Google), to the owner. */
  needsAttention: (bookingId: string, reason: string) =>
    `booking:${bookingId}:needs-attention:${reason}`,
};
