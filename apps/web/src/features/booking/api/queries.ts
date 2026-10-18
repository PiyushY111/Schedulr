import { queryOptions } from '@tanstack/react-query';

import { HOLD_SESSION_HEADER } from '@scheduler/shared';
import type {
  PublicEventPage,
  PublicLinkPage,
  PublicProfilePage,
  PublicSessionAttendees,
  PublicSnippetPage,
  SlotsResponse,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

const SLOTS_STALE_MS = 30_000;
const path = (...parts: string[]) => `/public/${parts.map(encodeURIComponent).join('/')}`;

export const publicProfileQuery = (username: string) =>
  queryOptions({
    queryKey: ['public', username] as const,
    queryFn: ({ signal }) => apiClient.get<PublicProfilePage>(path(username), { signal }),
  });

export const publicEventQuery = (username: string, slug: string) =>
  queryOptions({
    queryKey: ['public', username, slug] as const,
    queryFn: ({ signal }) => apiClient.get<PublicEventPage>(path(username, slug), { signal }),
  });

/**
 * Phase 12: who already joined the group session at `startUtc` (first names; only for events
 * that show their attendees).
 */
export const sessionAttendeesQuery = (username: string, slug: string, startUtc: string) =>
  queryOptions({
    queryKey: ['public', username, slug, 'attendees', startUtc] as const,
    queryFn: ({ signal }) =>
      apiClient.get<PublicSessionAttendees>(
        `${path(username, slug, 'attendees')}?startUtc=${encodeURIComponent(startUtc)}`,
        { signal },
      ),
    staleTime: SLOTS_STALE_MS,
  });

/** Phase 11 M2: `GET /public/links/:token`, the booking page in link mode. */
export const publicLinkQuery = (token: string) =>
  queryOptions({
    queryKey: ['public-link', token] as const,
    queryFn: ({ signal }) =>
      apiClient.get<PublicLinkPage>(`/public/links/${encodeURIComponent(token)}`, { signal }),
  });

/** Phase 11 M6: `GET /public/q/:token`, a snippet link's time (read-only on the server). */
export const publicSnippetQuery = (token: string) =>
  queryOptions({
    queryKey: ['public-snippet', token] as const,
    queryFn: ({ signal }) =>
      apiClient.get<PublicSnippetPage>(`/public/q/${encodeURIComponent(token)}`, { signal }),
  });

export interface SlotsParams {
  username: string;
  slug: string;
  /** Phase 11 M2: slots through a single-use link (its dates, focus blocks; no soft holds). */
  linkToken?: string | undefined;
  /** Phase 11: a reschedule's slots through the manage token (hidden events have no slug). */
  manageToken?: string | undefined;
  /** Dates in `tz`, both inclusive. */
  from: string;
  to: string;
  tz: string;
  duration: number;
}

/**
 * Bookable slots, fresh for 30 s and refetched when the tab regains focus so held or taken
 * times vanish. The hold session lets this tab keep seeing its own hold.
 */
export const slotsQuery = (params: SlotsParams, holdSession: string) =>
  queryOptions({
    queryKey: [
      'slots',
      params.username,
      params.slug,
      params.from,
      params.to,
      params.tz,
      params.duration,
      params.linkToken ?? null,
      params.manageToken ?? null,
    ] as const,
    queryFn: ({ signal }) => {
      const query = { from: params.from, to: params.to, tz: params.tz, duration: params.duration };
      if (params.manageToken !== undefined)
        return apiClient.get<SlotsResponse>(
          `/public/manage/${encodeURIComponent(params.manageToken)}/slots`,
          { query, signal },
        );
      if (params.linkToken !== undefined)
        return apiClient.get<SlotsResponse>(
          `/public/links/${encodeURIComponent(params.linkToken)}/slots`,
          { query, signal },
        );
      return apiClient.get<SlotsResponse>(`${path(params.username, params.slug)}/slots`, {
        query,
        headers: { [HOLD_SESSION_HEADER]: holdSession },
        signal,
      });
    },
    staleTime: SLOTS_STALE_MS,
    refetchOnWindowFocus: true,
  });

/** Every cached slots query of one event, whatever the month, zone or duration. */
export const eventSlotsKey = (username: string, slug: string) => ['slots', username, slug] as const;
