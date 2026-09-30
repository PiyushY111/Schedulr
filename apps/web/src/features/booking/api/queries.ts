import { queryOptions } from '@tanstack/react-query';

import { HOLD_SESSION_HEADER } from '@scheduler/shared';
import type { PublicEventPage, PublicProfilePage, SlotsResponse } from '@scheduler/shared';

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

export interface SlotsParams {
  username: string;
  slug: string;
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
    ] as const,
    queryFn: ({ signal }) =>
      apiClient.get<SlotsResponse>(`${path(params.username, params.slug)}/slots`, {
        query: { from: params.from, to: params.to, tz: params.tz, duration: params.duration },
        headers: { [HOLD_SESSION_HEADER]: holdSession },
        signal,
      }),
    staleTime: SLOTS_STALE_MS,
    refetchOnWindowFocus: true,
  });

/** Every cached slots query of one event, whatever the month, zone or duration. */
export const eventSlotsKey = (username: string, slug: string) => ['slots', username, slug] as const;
