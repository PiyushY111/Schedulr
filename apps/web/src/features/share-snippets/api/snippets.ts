import { queryOptions, useMutation } from '@tanstack/react-query';

import type { CreatedSnippet, SlotsResponse, SnippetCreateInput } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export const SNIPPETS_KEY = ['share-snippets'] as const;

export interface SnippetSlotsParams {
  eventTypeId: string;
  from: string;
  to: string;
  tz: string;
  duration: number;
}

/** The event's free starts over `from`…`to` (other people's bookings and holds already out). */
export const snippetSlotsQuery = (params: SnippetSlotsParams) =>
  queryOptions({
    queryKey: [
      ...SNIPPETS_KEY,
      'slots',
      params.eventTypeId,
      params.from,
      params.to,
      params.tz,
      params.duration,
    ] as const,
    queryFn: ({ signal }) =>
      apiClient.get<SlotsResponse>('/share-snippets/slots', { query: { ...params }, signal }),
    staleTime: 30_000,
  });

export function useCreateSnippet() {
  return useMutation({
    mutationFn: (input: SnippetCreateInput) =>
      apiClient.post<CreatedSnippet>('/share-snippets', input),
  });
}
