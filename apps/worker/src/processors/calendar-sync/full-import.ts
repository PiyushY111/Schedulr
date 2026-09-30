import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import type { CalendarProvider, ExternalBusyEvent, TokenManager } from '@scheduler/integrations';
import { addDays, DAY_MS, localDateOf, parseZone, startOfLocalDay } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';

import type { Clock } from '../../lib/clock';

import type { CalendarSyncRepository } from './repository';

export interface ImportDeps {
  repository: CalendarSyncRepository;
  provider: Pick<CalendarProvider, 'listEventsPage'>;
  tokens: TokenManager;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  importDays: number;
  maxEvents: number;
}

export type ImportOutcome =
  | { status: 'imported'; events: number }
  | { status: 'skipped'; reason: 'calendar_gone' | 'needs_reconnect' | 'too_many_events' };

const UTC = parseZone('UTC');

/** From the start of yesterday (UTC) to `importDays` from now. */
export function importWindow(now: number, importDays: number): Interval {
  return {
    start: startOfLocalDay(addDays(localDateOf(now, UTC), -1), UTC),
    end: now + importDays * DAY_MS,
  };
}

/**
 * Pages through a calendar's events in `window` and replaces its busy blocks there. Always
 * `singleEvents` + `showDeleted` (cancelled instances are dropped by the mapper), the parameters
 * Phase 9's incremental sync needs; its full resync calls this rather than paging itself.
 */
export async function importCalendarWindow(
  deps: ImportDeps,
  calendarId: string,
  window: Interval,
): Promise<ImportOutcome> {
  const calendar = await deps.repository.findCalendar(calendarId);
  if (calendar === null) return { status: 'skipped', reason: 'calendar_gone' };
  if (calendar.connectionStatus !== 'ACTIVE')
    return { status: 'skipped', reason: 'needs_reconnect' };

  const auth = deps.tokens.forConnection(calendar.connectionId);
  const events: ExternalBusyEvent[] = [];
  let pageToken: string | undefined;
  let syncToken: string | null = null;
  do {
    const page = await deps.provider.listEventsPage(auth, calendar.externalId, {
      timeMin: window.start,
      timeMax: window.end,
      pageToken,
      showDeleted: true,
    });
    events.push(...page.events);
    if (events.length > deps.maxEvents) {
      // Keep the old blocks: a partial import would free time that is actually busy.
      await deps.repository.setSyncError(calendarId, 'too_many_events');
      return { status: 'skipped', reason: 'too_many_events' };
    }
    pageToken = page.nextPageToken ?? undefined;
    syncToken = page.nextSyncToken;
  } while (pageToken !== undefined);

  await deps.repository.replaceBusyBlocks(calendarId, window, events, syncToken);
  await invalidateAvailability(deps.redis, calendar.userId);
  return { status: 'imported', events: events.length };
}

export const fullImport = (deps: ImportDeps, calendarId: string) =>
  importCalendarWindow(deps, calendarId, importWindow(deps.clock.now(), deps.importDays));
