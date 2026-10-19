import { keepPreviousData, queryOptions } from '@tanstack/react-query';

import type { SeriesPreview, SeriesPreviewRequest } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

/** Phase 13 M5: which dates of a series are free right now (re-checked when it is booked). */
export const seriesPreviewQuery = (username: string, slug: string, body: SeriesPreviewRequest) =>
  queryOptions({
    queryKey: ['public', username, slug, 'series-preview', body] as const,
    queryFn: ({ signal }) =>
      apiClient.post<SeriesPreview>(
        `/public/series/${encodeURIComponent(username)}/${encodeURIComponent(slug)}/preview`,
        body,
        { signal },
      ),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

/** `details.conflicts` of a 409 SERIES_CONFLICT: the dates that refused (nothing was booked). */
export function seriesConflictsOf(details: unknown): { index: number; startUtc: string }[] {
  const conflicts = (details as { conflicts?: unknown } | undefined)?.conflicts;
  if (!Array.isArray(conflicts)) return [];
  return conflicts.filter(
    (conflict): conflict is { index: number; startUtc: string } =>
      typeof (conflict as { index?: unknown }).index === 'number' &&
      typeof (conflict as { startUtc?: unknown }).startUtc === 'string',
  );
}
