import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { SendEmail } from '@scheduler/email-engine';
import {
  digestSchedulerIds,
  isDigestSchedulerId,
  syncDigestSchedulers,
  userIdOfDigestScheduler,
} from '@scheduler/jobs';
import type { DigestSchedulerQueue } from '@scheduler/jobs';
import {
  addDays,
  localDateOf,
  localDayBounds,
  parseZone,
  startOfLocalDay,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs, IanaZone, Interval, LocalDate } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type { DigestSettings } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import type { LocationSnapshot } from '../booking-effects/repository';

export interface DigestOwner {
  id: string;
  name: string;
  email: string;
  timeZone: string;
  timeFormat: 'H12' | 'H24';
  settings: DigestSettings;
}

/** A confirmed booking as a digest lists it. */
export interface DigestMeetingRow {
  uid: string;
  title: string;
  inviteeName: string;
  start: EpochMs;
  end: EpochMs;
  location: LocationSnapshot;
  meetingUrl: string | null;
}

export interface WeekStats {
  meetings: number;
  cancellations: number;
  reschedules: number;
  noShows: number;
  meetingMinutes: number;
}

export interface DigestRepository {
  owner: (userId: string) => Promise<DigestOwner | null>;
  /** Every owner, for the reconcile. */
  owners: () => Promise<DigestOwner[]>;
  /** Confirmed bookings starting in `[range.start, range.end)`, by start. */
  meetings: (userId: string, range: Interval) => Promise<DigestMeetingRow[]>;
  /** Upcoming active bookings flagged in Google (Phase 9) or with an email problem (Phase 7). */
  attention: (
    userId: string,
    now: EpochMs,
  ) => Promise<{ needsAttention: number; emailIssues: number }>;
  weekStats: (userId: string, range: Interval, now: EpochMs) => Promise<WeekStats>;
}

/** The maintenance queue's scheduler API (sync, list and remove). */
export type DigestSchedulerStore = DigestSchedulerQueue & Pick<Queue, 'getJobSchedulers'>;

export interface DigestJobsDeps {
  repository: DigestRepository;
  sendEmail: SendEmail;
  schedulers: DigestSchedulerStore;
  clock: Clock;
  webUrl: string;
  logger: Pick<Logger, 'info' | 'warn'>;
}

export type DigestResult =
  { status: 'sent'; deduped: boolean } | { status: 'off' | 'empty' | 'no-owner' };

const WEEK_DAYS = 7;
const isWebLink = (href: string | null): href is string =>
  href !== null && /^https?:\/\//.test(href);

/**
 * Phase 10 M5: the owner's daily agenda and weekly summary (scheduled per owner by
 * `syncDigestSchedulers`), and the reconcile that rebuilds those schedulers from the database.
 * Dates are the owner's local dates; each email is deduped per owner and local date, so a
 * scheduler that fires twice sends once.
 */
export function createDigestJobs(deps: DigestJobsDeps) {
  const { repository, clock, webUrl } = deps;
  const urls = {
    bookings: `${webUrl}/app/bookings`,
    preferences: `${webUrl}/app/settings/notifications`,
    booking: (uid: string) => `${webUrl}/app/bookings?booking=${encodeURIComponent(uid)}`,
  };

  const meetingOf = (row: DigestMeetingRow, owner: DigestOwner) => {
    const where = resolveLocation(
      row.location.location,
      { inviteePhone: row.location.inviteePhone, hostName: owner.name, meetingUrl: row.meetingUrl },
      'host',
    );
    return {
      eventTitle: row.title,
      inviteeName: row.inviteeName,
      startUtc: toIsoUtc(row.start),
      endUtc: toIsoUtc(row.end),
      location:
        where.kind === 'none'
          ? null
          : { text: where.text, url: isWebLink(where.href) ? where.href : null },
      bookingUrl: urls.booking(row.uid),
    };
  };

  const shared = (owner: DigestOwner) => ({
    name: owner.name,
    recipientTimeZone: owner.timeZone,
    timeFormat: owner.timeFormat,
    bookingsUrl: urls.bookings,
    preferencesUrl: urls.preferences,
  });

  /** The owner's local date now, and the local days from it. */
  const today = (zone: IanaZone): LocalDate => localDateOf(clock.now(), zone);
  const days = (from: LocalDate, count: number, zone: IanaZone): Interval => ({
    start: startOfLocalDay(from, zone),
    end: startOfLocalDay(addDays(from, count), zone),
  });

  async function agenda(userId: string): Promise<DigestResult> {
    const owner = await repository.owner(userId);
    if (owner === null) return { status: 'no-owner' };
    if (!owner.settings.agendaEnabled) return { status: 'off' };
    const zone = parseZone(owner.timeZone);
    const date = today(zone);
    const [rows, attention] = await Promise.all([
      repository.meetings(userId, localDayBounds(date, zone)),
      repository.attention(userId, clock.now()),
    ]);
    const quiet =
      rows.length === 0 && attention.needsAttention === 0 && attention.emailIssues === 0;
    if (quiet && owner.settings.agendaSkipEmpty) return { status: 'empty' };
    const result = await deps.sendEmail({
      template: 'digest.agenda',
      category: 'DIGEST',
      to: { email: owner.email, name: owner.name },
      dedupeKey: `agenda:${userId}:${date}`,
      data: {
        ...shared(owner),
        date,
        meetings: rows.map((row) => meetingOf(row, owner)),
        ...attention,
      },
    });
    return { status: 'sent', deduped: result.deduped };
  }

  async function weekly(userId: string): Promise<DigestResult> {
    const owner = await repository.owner(userId);
    if (owner === null) return { status: 'no-owner' };
    if (!owner.settings.weeklyEnabled) return { status: 'off' };
    const zone = parseZone(owner.timeZone);
    const date = today(zone);
    const weekStart = addDays(date, -WEEK_DAYS);
    const [lastWeek, upcoming] = await Promise.all([
      repository.weekStats(userId, days(weekStart, WEEK_DAYS, zone), clock.now()),
      repository.meetings(userId, days(date, WEEK_DAYS, zone)),
    ]);
    const result = await deps.sendEmail({
      template: 'digest.weekly',
      category: 'DIGEST',
      to: { email: owner.email, name: owner.name },
      dedupeKey: `weekly:${userId}:${date}`,
      data: {
        ...shared(owner),
        weekStart,
        lastWeek,
        nextWeek: upcoming.map((row) => meetingOf(row, owner)),
      },
    });
    return { status: 'sent', deduped: result.deduped };
  }

  /**
   * Startup + nightly: every owner's schedulers match their settings, and schedulers of owners
   * who are gone are removed. One owner failing does not stop the others; the job then fails so
   * BullMQ retries.
   */
  async function reconcile(): Promise<{ owners: number; removed: number }> {
    const owners = await repository.owners();
    const known = new Set<string>();
    let failed = 0;
    for (const owner of owners) {
      try {
        await syncDigestSchedulers(deps.schedulers, owner.id, {
          timeZone: owner.timeZone,
          ...owner.settings,
        });
        const ids = digestSchedulerIds(owner.id);
        if (owner.settings.agendaEnabled) known.add(ids.agenda);
        if (owner.settings.weeklyEnabled) known.add(ids.weekly);
      } catch (error) {
        failed += 1;
        deps.logger.warn({ err: error, userId: owner.id }, 'Could not sync digest schedulers');
      }
    }
    const ownerIds = new Set(owners.map((owner) => owner.id));
    const stale = (await deps.schedulers.getJobSchedulers(0, -1))
      .map((scheduler) => scheduler.key)
      .filter((key) => isDigestSchedulerId(key) && !known.has(key))
      .filter((key) => !ownerIds.has(userIdOfDigestScheduler(key)));
    for (const key of stale) await deps.schedulers.removeJobScheduler(key);
    deps.logger.info(
      { owners: owners.length, removed: stale.length, failed },
      'Digest schedulers reconciled',
    );
    if (failed > 0) throw new Error(`Digest schedulers failed for ${String(failed)} owner(s)`);
    return { owners: owners.length, removed: stale.length };
  }

  return { agenda, weekly, reconcile };
}

export type DigestJobs = ReturnType<typeof createDigestJobs>;
