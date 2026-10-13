import type { Queue } from 'bullmq';
import { z } from 'zod';

/** Phase 10 M5: maintenance jobs for the owner's daily agenda and weekly summary. */
export const DIGEST_JOB = {
  AGENDA: 'digest-agenda',
  WEEKLY: 'digest-weekly',
  /** Startup + nightly: make the schedulers match the database (survives a Redis flush). */
  RECONCILE: 'digest-reconcile',
} as const;

export const digestJobSchema = z.strictObject({ userId: z.uuid() });
export type DigestJobPayload = z.infer<typeof digestJobSchema>;

/** What a sync needs: the owner's zone and the digest settings (shared `DigestSettings`). */
export interface DigestScheduleInput {
  timeZone: string;
  agendaEnabled: boolean;
  /** `HH:mm` in `timeZone`. */
  agendaLocalTime: string;
  weeklyEnabled: boolean;
  /** ISO weekday 1 (Monday) … 7 (Sunday). */
  weeklyWeekday: number;
  weeklyLocalTime: string;
}

export interface DigestRepeat {
  pattern: string;
  tz: string;
}

/** The slice of a BullMQ `Queue` a sync needs (the maintenance queue). */
export type DigestSchedulerQueue = Pick<Queue, 'upsertJobScheduler' | 'removeJobScheduler'>;

const AGENDA_PREFIX = 'agenda:';
const WEEKLY_PREFIX = 'weekly:';

/** One scheduler per owner and digest: re-upserting the same id replaces it. */
export const digestSchedulerIds = (userId: string) => ({
  agenda: `${AGENDA_PREFIX}${userId}`,
  weekly: `${WEEKLY_PREFIX}${userId}`,
});

export const isDigestSchedulerId = (id: string): boolean =>
  id.startsWith(AGENDA_PREFIX) || id.startsWith(WEEKLY_PREFIX);

export const userIdOfDigestScheduler = (id: string): string => id.slice(id.indexOf(':') + 1);

function cronAt(localTime: string): { minute: number; hour: number } {
  const [hour = 0, minute = 0] = localTime.split(':').map(Number);
  return { minute, hour };
}

/** Cron weekdays run 0 (Sunday) … 6; ISO runs 1 (Monday) … 7 (Sunday). */
const cronWeekday = (isoWeekday: number) => isoWeekday % 7;

/**
 * The repeat options of each digest (null when off). BullMQ evaluates the cron in the owner's
 * zone, so 07:30 stays 07:30 across DST; a time inside a spring-forward gap runs once, just
 * after the gap.
 */
export function digestSchedules(input: DigestScheduleInput): {
  agenda: DigestRepeat | null;
  weekly: DigestRepeat | null;
} {
  const agenda = cronAt(input.agendaLocalTime);
  const weekly = cronAt(input.weeklyLocalTime);
  return {
    agenda: input.agendaEnabled
      ? { pattern: `${String(agenda.minute)} ${String(agenda.hour)} * * *`, tz: input.timeZone }
      : null,
    weekly: input.weeklyEnabled
      ? {
          pattern: `${String(weekly.minute)} ${String(weekly.hour)} * * ${String(cronWeekday(input.weeklyWeekday))}`,
          tz: input.timeZone,
        }
      : null,
  };
}

/** Digest jobs are small and recur; keep Redis tidy. */
const JOB_OPTS = { removeOnComplete: true, removeOnFail: 100 } as const;

/**
 * Makes the owner's digest schedulers match their settings: upserts what is on, removes what is
 * off. Idempotent; call after the preferences or the owner's zone change.
 */
export async function syncDigestSchedulers(
  queue: DigestSchedulerQueue,
  userId: string,
  input: DigestScheduleInput,
): Promise<void> {
  const ids = digestSchedulerIds(userId);
  const schedules = digestSchedules(input);
  const data: DigestJobPayload = { userId };
  const jobs = [
    [ids.agenda, schedules.agenda, DIGEST_JOB.AGENDA],
    [ids.weekly, schedules.weekly, DIGEST_JOB.WEEKLY],
  ] as const;
  for (const [id, repeat, name] of jobs) {
    if (repeat === null) await queue.removeJobScheduler(id);
    else await queue.upsertJobScheduler(id, repeat, { name, data, opts: JOB_OPTS });
  }
}
