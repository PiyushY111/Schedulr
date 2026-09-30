import { z } from 'zod';

import { isoDate } from './common';

/** One bookable slot; instants are RFC 3339 UTC (`2026-10-05T03:30:00Z`). */
export const slotSchema = z.object({ start: z.string(), end: z.string() });

/**
 * `GET /public/:username/:eventSlug/slots` and the owner preview. Days are dates in `timeZone`
 * (the invitee's); days without slots are left out.
 */
export const slotsResponseSchema = z.object({
  timeZone: z.string(),
  duration: z.number().int().positive(),
  days: z.array(z.object({ date: isoDate, slots: z.array(slotSchema) })),
});

export type Slot = z.infer<typeof slotSchema>;
export type SlotsResponse = z.infer<typeof slotsResponseSchema>;

/** The longest `from`–`to` span one request may ask for (both ends inclusive). */
export const MAX_SLOTS_RANGE_DAYS = 45;
