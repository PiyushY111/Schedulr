import { z } from 'zod';

/** Turnstile `action` for the booking widget; the API checks siteverify echoes it. */
export const BOOKING_TURNSTILE_ACTION = 'booking';

/**
 * Sent with `GET /public/:username/:eventSlug` when bot protection is on (Phase 8 M2).
 * `formToken` is a signed "rendered at" timestamp; `turnstileSiteKey` is null when the API runs
 * without Turnstile (development: honeypot and timing checks only).
 */
export interface PublicBotCheck {
  turnstileSiteKey: string | null;
  formToken: string;
}

const MAX_TURNSTILE_TOKEN = 2048;
const MAX_FORM_TOKEN = 256;
const MAX_HONEYPOT = 500;

/**
 * The `bot` member of a booking body. Kept apart from the booking itself: it is stripped before
 * validation and is not part of the Idempotency-Key request hash (a retry may carry a new token).
 * `website` is the honeypot: real visitors never see or fill it.
 */
export const botCheckSchema = z.strictObject({
  turnstileToken: z.string().max(MAX_TURNSTILE_TOKEN).optional(),
  formToken: z.string().max(MAX_FORM_TOKEN).optional(),
  website: z.string().max(MAX_HONEYPOT).optional(),
});

export type BotCheck = z.infer<typeof botCheckSchema>;
