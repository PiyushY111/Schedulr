import type { Redis } from 'ioredis';

import type { CalendarProvider, TokenManager } from '@scheduler/integrations';
import { enqueueFullImport } from '@scheduler/jobs';
import { fromDbInstant, normalize } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';

import type { Clock } from '../../lib/clock';
import type { Logger } from '../../lib/logger';
import type { CalendarSyncQueue } from '../integrations/oauth.service';

import type { BusyBlockRow, BusyRepository, ConflictCalendar } from './busy.repository';

export interface BusyOptions {
  /**
   * Phase 13 collective events: throw {@link BusyUnknownError} instead of guessing when the host's
   * busy time cannot be known (a connection needs reconnecting, or a stale calendar's FreeBusy
   * fallback failed). One-host events keep using stored blocks then.
   */
  failClosed?: boolean;
}

/** Phase 13: a collective host's busy time is unknown, so their slots must be hidden. */
export class BusyUnknownError extends Error {
  override readonly name = 'BusyUnknownError';

  constructor(
    readonly userId: string,
    readonly reason: 'needs_reconnect' | 'free_busy_failed',
  ) {
    super(`Busy time of ${userId} is unknown (${reason})`);
  }
}

/** Where busy time comes from: Google busy blocks (Phase 5) and bookings (Phase 6). */
export interface BusySource {
  listBusy(ownerId: string, range: Interval, options?: BusyOptions): Promise<Interval[]>;
}

/** Nothing is busy (Phase 4 default; tests of the engine alone). */
export const emptyBusySource: BusySource = { listBusy: () => Promise.resolve([]) };

export interface CalendarBusySourceDeps {
  repository: BusyRepository;
  provider: Pick<CalendarProvider, 'freeBusy'>;
  tokens: TokenManager;
  redis: Pick<Redis, 'get' | 'set'>;
  syncQueue: CalendarSyncQueue;
  clock: Clock;
  logger: Logger;
  staleAfterMin: number;
  /** The slots request waits at most this long for Google. */
  freeBusyTimeoutMs?: number;
}

const FREE_BUSY_TIMEOUT_MS = 1_500;
const FREE_BUSY_CACHE_SEC = 120;
const MINUTE_MS = 60_000;

/** D3: toggles are applied here, at query time, so changing one needs no re-import. */
function counts(block: BusyBlockRow, calendar: ConflictCalendar): boolean {
  if (block.bookingId !== null) return false; // our own booking: Phase 6 counts bookings itself
  if (calendar.ignoreFree && block.transparency === 'transparent') return false;
  if (calendar.ignoreAllDay && block.isAllDay) return false;
  if (calendar.ignoreDeclined && block.selfResponse === 'declined') return false;
  return true;
}

const freeBusyKey = (calendarId: string, range: Interval) =>
  `fb:${calendarId}:${String(range.start)}-${String(range.end)}`;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`FreeBusy took longer than ${String(ms)} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Google busy time for the slots engine: imported blocks, filtered by each calendar's toggles.
 * A calendar whose import is stale (or has not run yet) is asked through FreeBusy instead, with
 * a short timeout and a 2-minute cache; if that fails the stored blocks are used. FreeBusy
 * cannot apply the declined toggle and already drops free events: acceptable for a fallback.
 */
export function createCalendarBusySource(deps: CalendarBusySourceDeps): BusySource {
  const { repository, redis, logger } = deps;
  const timeoutMs = deps.freeBusyTimeoutMs ?? FREE_BUSY_TIMEOUT_MS;

  async function viaFreeBusy(
    calendar: ConflictCalendar,
    range: Interval,
  ): Promise<Interval[] | null> {
    const key = freeBusyKey(calendar.id, range);
    const cached = await redis.get(key);
    if (cached !== null) return JSON.parse(cached) as Interval[];
    try {
      const auth = deps.tokens.forConnection(calendar.connectionId);
      const result = await withTimeout(
        deps.provider.freeBusy(auth, [calendar.externalId], range),
        timeoutMs,
      );
      const busy = result.busy.get(calendar.externalId);
      if (busy === undefined)
        throw result.failed.get(calendar.externalId) ?? new Error('No FreeBusy answer');
      await redis.set(key, JSON.stringify(busy), 'EX', FREE_BUSY_CACHE_SEC);
      return busy;
    } catch (error) {
      logger.warn(
        { err: error, calendarId: calendar.id },
        'FreeBusy fallback failed; using stored busy blocks',
      );
      return null;
    }
  }

  async function reimport(calendarId: string) {
    try {
      await enqueueFullImport(deps.syncQueue, calendarId, 'scheduled', deps.clock.now());
    } catch (error) {
      logger.warn({ err: error, calendarId }, 'Could not enqueue a busy import');
    }
  }

  return {
    async listBusy(ownerId, range, options = {}) {
      // Owner blocks (Phase 9 M7) count even on a calendar that does not check conflicts.
      const [calendars, ownerBlocks, broken] = await Promise.all([
        repository.conflictCalendars(ownerId),
        repository.ownerBlocksIn(ownerId, range),
        options.failClosed === true ? repository.hasBrokenConnection(ownerId) : false,
      ]);
      if (broken) throw new BusyUnknownError(ownerId, 'needs_reconnect');
      const blocked = ownerBlocks.map((block) => ({
        start: fromDbInstant(block.startUtc),
        end: fromDbInstant(block.endUtc),
      }));
      if (calendars.length === 0) return normalize(blocked);
      const staleBefore = deps.clock.now() - deps.staleAfterMin * MINUTE_MS;
      const stale = calendars.filter(
        (c) => c.lastSyncedAt === null || fromDbInstant(c.lastSyncedAt) < staleBefore,
      );

      const [blocks, fallbacks] = await Promise.all([
        repository.blocksIn(
          calendars.map((c) => c.id),
          range,
        ),
        Promise.all(
          stale.map(async (calendar) => [calendar.id, await viaFreeBusy(calendar, range)] as const),
        ),
      ]);
      await Promise.all(stale.map((calendar) => reimport(calendar.id)));

      if (options.failClosed === true && fallbacks.some(([, busy]) => busy === null)) {
        throw new BusyUnknownError(ownerId, 'free_busy_failed');
      }
      const replaced = new Map(
        fallbacks.filter((entry): entry is readonly [string, Interval[]] => entry[1] !== null),
      );
      const byId = new Map(calendars.map((c) => [c.id, c]));
      const fromBlocks = blocks
        .filter((block) => !replaced.has(block.calendarId))
        .filter((block) => {
          const calendar = byId.get(block.calendarId);
          return calendar !== undefined && counts(block, calendar);
        })
        .map((block) => ({
          start: fromDbInstant(block.startUtc),
          end: fromDbInstant(block.endUtc),
        }));
      return normalize([...fromBlocks, ...blocked, ...[...replaced.values()].flat()]);
    },
  };
}
