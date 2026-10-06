import { isValidZone, parseZone } from '@scheduler/scheduling';
import type { IanaZone } from '@scheduler/scheduling';

import { ProviderNotFoundError, ProviderSyncTokenExpiredError } from '../errors';
import type {
  ExternalEventChange,
  ListChangesPage,
  ListChangesQuery,
  AccessTokenSource,
} from '../types';

import type { GoogleFetch } from './http';
import { mapEvent } from './map-event';
import { eventsListSchema } from './schemas';
import type { GoogleEvent } from './schemas';

/** Smaller than the windowed import's pages: `singleEvents` turns one series edit into many. */
const CHANGES_PAGE_SIZE = '250';

/** `schedulerVersion` as we wrote it, or null (not ours / not a positive integer). */
export function bookingVersionOf(event: GoogleEvent): number | null {
  const raw = event.extendedProperties?.private?.schedulerVersion;
  const version = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(version) && version > 0 ? version : null;
}

export function changeOf(event: GoogleEvent, zone: IanaZone): ExternalEventChange {
  const busy = mapEvent(event, zone);
  return busy === null
    ? { type: 'removed', externalEventId: event.id }
    : { type: 'upsert', event: busy, bookingVersion: bookingVersionOf(event) };
}

/**
 * Phase 9 M2: `events.list?syncToken=`. Same `singleEvents`/`showDeleted` as the windowed import
 * that produced the first token (Google requires matching parameters), and none of the ones it
 * forbids with a token (`timeMin`, `timeMax`, `orderBy`, …). A 410 means the token is dead.
 */
export function createListEventChanges(google: GoogleFetch) {
  return async (
    auth: AccessTokenSource,
    calendarId: string,
    { syncToken, pageToken }: ListChangesQuery,
  ): Promise<ListChangesPage> => {
    try {
      const page = await google({
        auth,
        method: 'GET',
        path: `/calendars/${encodeURIComponent(calendarId)}/events`,
        query: {
          syncToken,
          singleEvents: 'true',
          showDeleted: 'true',
          maxResults: CHANGES_PAGE_SIZE,
          pageToken,
        },
        schema: eventsListSchema,
        schemaName: 'EventsList',
      });
      const zone =
        page.timeZone !== undefined && isValidZone(page.timeZone)
          ? page.timeZone
          : parseZone('UTC');
      return {
        changes: page.items.map((event) => changeOf(event, zone)),
        nextPageToken: page.nextPageToken ?? null,
        nextSyncToken: page.nextSyncToken ?? null,
      };
    } catch (error) {
      if (error instanceof ProviderNotFoundError && error.status === 410)
        throw new ProviderSyncTokenExpiredError();
      throw error;
    }
  };
}
