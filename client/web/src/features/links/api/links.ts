import { infiniteQueryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  CreatedLink,
  CreatedOneOff,
  LinkCreate,
  OneOffCreate,
  LinksPage,
  LinkState,
  SingleUseLinkView,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export const LINKS_KEY = ['links'] as const;

const path = (id: string, suffix = '') => `/links/${encodeURIComponent(id)}${suffix}`;

/** One tab of the links manager, newest first, paged by cursor. */
export const linksQuery = (state: LinkState, eventTypeId?: string) =>
  infiniteQueryOptions({
    queryKey: [...LINKS_KEY, state, eventTypeId ?? 'all'] as const,
    queryFn: ({ pageParam, signal }) =>
      apiClient.get<LinksPage>('/links', {
        query: {
          state,
          ...(eventTypeId === undefined ? {} : { eventTypeId }),
          ...(pageParam === null ? {} : { cursor: pageParam }),
        },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });

/** Any change can move a link between tabs: refetch them all. */
function useRefreshLinks() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: LINKS_KEY });
}

export function useCreateLink() {
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (input: LinkCreate) => apiClient.post<CreatedLink>('/links', input),
    onSuccess: () => refresh(),
  });
}

/** Phase 11 M3: a one-off meeting (its own title, duration, place and windows). */
export function useCreateOneOff() {
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (input: OneOffCreate) => apiClient.post<CreatedOneOff>('/one-off-meetings', input),
    onSuccess: () => refresh(),
  });
}

export function useRevokeLink() {
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<SingleUseLinkView>(path(id, '/revoke')),
    onSuccess: () => refresh(),
  });
}

export function useDuplicateLink() {
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<CreatedLink>(path(id, '/duplicate')),
    onSuccess: () => refresh(),
  });
}

/** D2: the URL of an active link again, for "Copy". */
export const fetchLinkUrl = (id: string) => apiClient.get<{ url: string }>(path(id, '/url'));
