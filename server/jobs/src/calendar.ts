import { z } from 'zod';

/** BullMQ refuses `:` in custom job ids, so dedupe ids join their parts with `_`. */
const jobId = (...parts: (string | number)[]) => parts.join('_');

const MINUTE_MS = 60_000;
const IMPORT_BUCKET_MS = 10 * MINUTE_MS;

export const FULL_IMPORT_REASONS = ['initial', 'scheduled', 'manual', 'toggle'] as const;
export type FullImportReason = (typeof FULL_IMPORT_REASONS)[number];

// --- calendar-sync -------------------------------------------------------------------------

export const syncCalendarListSchema = z.strictObject({ connectionId: z.uuid() });
export const fullImportSchema = z.strictObject({
  calendarId: z.uuid(),
  reason: z.enum(FULL_IMPORT_REASONS),
});
export const refreshAllSchema = z.strictObject({});

export type SyncCalendarListPayload = z.infer<typeof syncCalendarListSchema>;
export type FullImportPayload = z.infer<typeof fullImportSchema>;

export const calendarSyncJobIds = {
  /** At most one calendar-list sync per connection per minute. */
  syncCalendarList: (connectionId: string, now: number) =>
    jobId('scl', connectionId, Math.floor(now / MINUTE_MS)),
  /** Scheduled/initial/toggle imports coalesce per 10 minutes; manual ones per minute. */
  fullImport: (calendarId: string, reason: FullImportReason, now: number) =>
    reason === 'manual'
      ? jobId('fi', calendarId, 'm', Math.floor(now / MINUTE_MS))
      : jobId('fi', calendarId, Math.floor(now / IMPORT_BUCKET_MS)),
};

/**
 * `provider` is a custom backoff (the worker's `backoffStrategy`): exponential from 1 s, but
 * never sooner than a rate-limit error's `Retry-After`.
 */
export const PROVIDER_BACKOFF = 'provider';
export const calendarSyncJobOptions = {
  attempts: 5,
  backoff: { type: PROVIDER_BACKOFF, delay: 1000 },
} as const;

// --- calendar-write ------------------------------------------------------------------------

const epochMs = z.int().nonnegative();

/** Everything the Google event must look like for one booking version (decision D6). */
export const calendarWriteSnapshotSchema = z.strictObject({
  bookingId: z.uuid(),
  version: z.int().min(1),
  userId: z.uuid(),
  /** Written before deterministic ids existed: also search by the private property. */
  legacy: z.boolean().optional(),
  event: z
    .strictObject({
      summary: z.string().min(1).max(1024),
      description: z.string().max(8192),
      start: epochMs,
      end: epochMs,
      timeZone: z.string().min(1),
      attendees: z
        .array(z.strictObject({ email: z.email(), displayName: z.string().max(200).optional() }))
        .max(50),
      location: z.string().max(1024).nullable(),
      conference: z.enum(['google_meet']).nullable(),
    })
    .refine((event) => event.end > event.start, {
      path: ['end'],
      message: 'end must be after start',
    }),
});

export const cancelEventSchema = z.strictObject({
  bookingId: z.uuid(),
  version: z.int().min(1),
  userId: z.uuid(),
  /** Defaults to the owner's `googleSendsInvites` setting. */
  sendUpdates: z.enum(['all', 'none']).optional(),
});

export const ensureMeetLinkSchema = z.strictObject({
  bookingId: z.uuid(),
  version: z.int().min(1),
  userId: z.uuid(),
  calendarExternalId: z.string().min(1),
  externalEventId: z.string().min(1),
});

export type CalendarWriteSnapshot = z.infer<typeof calendarWriteSnapshotSchema>;
export type CancelEventPayload = z.infer<typeof cancelEventSchema>;
export type EnsureMeetLinkPayload = z.infer<typeof ensureMeetLinkSchema>;

export const calendarWriteJobIds = {
  upsert: (bookingId: string, version: number) =>
    jobId('cw', bookingId, `v${String(version)}`, 'upsert'),
  cancel: (bookingId: string, version: number) =>
    jobId('cw', bookingId, `v${String(version)}`, 'cancel'),
  meet: (bookingId: string, version: number) =>
    jobId('cw', bookingId, `v${String(version)}`, 'meet'),
};

/** ≈ 8 minutes of retries (2 s, 4 s, … 256 s) before a write lands in the dead letters. */
export const calendarWriteJobOptions = {
  attempts: 8,
  backoff: { type: PROVIDER_BACKOFF, delay: 2000 },
} as const;
