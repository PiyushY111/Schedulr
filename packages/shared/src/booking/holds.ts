import { z } from 'zod';

/** The header naming a browser's booking session (a random v4 UUID kept in sessionStorage). */
export const HOLD_SESSION_HEADER = 'X-Hold-Session';

export const holdSessionSchema = z.uuid({
  version: 'v4',
  message: 'Send a random v4 UUID in X-Hold-Session',
});

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** `POST /public/holds` */
export const holdCreateSchema = z.strictObject({
  username: z.string().min(1).max(64),
  eventSlug: z.string().min(1).max(60),
  startUtc: z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-05T10:00:00Z'),
  durationMin: z.int().min(5).max(720),
});

export type HoldCreate = z.infer<typeof holdCreateSchema>;

export interface HoldView {
  holdId: string;
  /** ISO instant; the hold is gone after this. */
  expiresAt: string;
}
