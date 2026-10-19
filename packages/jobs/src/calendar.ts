import { z } from 'zod';

/** BullMQ refuses `:` in custom job ids, so dedupe ids join their parts with `_`. */
const jobId = (...parts: (string | number)[]) => parts.join('_');

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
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

/** Phase 9: push channels and the incremental sync a notification triggers. */
export const watchStartSchema = z.strictObject({ calendarId: z.uuid() });
export const watchStopSchema = z.strictObject({ calendarId: z.uuid() });
export const incrementalSyncSchema = z.strictObject({ calendarId: z.uuid() });
/** M2: the sync token was rejected (410): re-import the window and take a fresh token. */
export const fullResyncSchema = z.strictObject({ calendarId: z.uuid() });
/** M3: scheduler fan-outs (empty payloads) and the per-calendar nightly reconciliation. */
export const renewChannelsSchema = z.strictObject({});
export const safetyPollSchema = z.strictObject({});
export const reconcileAllSchema = z.strictObject({});
export const reconcileCalendarSchema = z.strictObject({ calendarId: z.uuid() });

export type SyncCalendarListPayload = z.infer<typeof syncCalendarListSchema>;
export type WatchStartPayload = z.infer<typeof watchStartSchema>;
export type WatchStopPayload = z.infer<typeof watchStopSchema>;
export type IncrementalSyncPayload = z.infer<typeof incrementalSyncSchema>;
export type FullImportPayload = z.infer<typeof fullImportSchema>;
export type FullResyncPayload = z.infer<typeof fullResyncSchema>;
export type ReconcileCalendarPayload = z.infer<typeof reconcileCalendarSchema>;

/**
 * A burst of Google notifications for one calendar becomes one sync: the first schedules it
 * this far ahead, later ones in the window are dropped, and the run sees every change in it.
 */
export const INCREMENTAL_COALESCE_MS = 2000;

/** BullMQ deduplication ids (a pending job with the same id absorbs new ones). */
export const calendarSyncDedupeIds = {
  watch: (calendarId: string) => jobId('watch', calendarId),
  incremental: (calendarId: string) => jobId('inc', calendarId),
  resync: (calendarId: string) => jobId('resync', calendarId),
};

export const calendarSyncJobIds = {
  /** At most one calendar-list sync per connection per minute. */
  syncCalendarList: (connectionId: string, now: number) =>
    jobId('scl', connectionId, Math.floor(now / MINUTE_MS)),
  /** Scheduled/initial/toggle imports coalesce per 10 minutes; manual ones per minute. */
  fullImport: (calendarId: string, reason: FullImportReason, now: number) =>
    reason === 'manual'
      ? jobId('fi', calendarId, 'm', Math.floor(now / MINUTE_MS))
      : jobId('fi', calendarId, Math.floor(now / IMPORT_BUCKET_MS)),
  /** Phase 9 M3: one reconciliation per calendar per UTC day. */
  reconcile: (calendarId: string, now: number) =>
    jobId('rec', calendarId, Math.floor(now / DAY_MS)),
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
  /**
   * Phase 13 M5: the event is a series' (one Google event for every date, D6): its id derives
   * from the series, `version` is the series' and the result is recorded on the series.
   * `bookingId` is then the series' first date.
   */
  seriesId: z.uuid().optional(),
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
      /** Phase 13 M5: RFC 5545 lines (`RRULE:…`, `EXDATE:…`) of a recurring series' event. */
      recurrence: z.array(z.string().min(1).max(200)).max(30).optional(),
    })
    .refine((event) => event.end > event.start, {
      path: ['end'],
      message: 'end must be after start',
    }),
});

export const cancelEventSchema = z.strictObject({
  bookingId: z.uuid(),
  /** Phase 13 M5: cancel the series' event (see the snapshot). */
  seriesId: z.uuid().optional(),
  version: z.int().min(1),
  userId: z.uuid(),
  /** Defaults to the owner's `googleSendsInvites` setting. */
  sendUpdates: z.enum(['all', 'none']).optional(),
});

export const ensureMeetLinkSchema = z.strictObject({
  bookingId: z.uuid(),
  /** Phase 13 M5: the link of a series' event (recorded on the series). */
  seriesId: z.uuid().optional(),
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
  /** Phase 9 M3: re-writing the same version on the owner's request (one job per request). */
  restore: (bookingId: string, version: number, requestedAt: number) =>
    jobId('cw', bookingId, `v${String(version)}`, 'restore', requestedAt),
  meet: (bookingId: string, version: number) =>
    jobId('cw', bookingId, `v${String(version)}`, 'meet'),
};

/** ≈ 8 minutes of retries (2 s, 4 s, … 256 s) before a write lands in the dead letters. */
export const calendarWriteJobOptions = {
  attempts: 8,
  backoff: { type: PROVIDER_BACKOFF, delay: 2000 },
} as const;
