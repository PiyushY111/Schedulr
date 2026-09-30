import { skipToken, useQuery } from '@tanstack/react-query';

import type { SlotsResponse } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export interface PreviewParams {
  eventTypeId: string;
  /** Dates in `tz`, both inclusive. */
  from: string;
  to: string;
  tz: string;
  duration: number;
}

/**
 * The owner preview: the same engine output invitees get, uncached on the server. The web app
 * only renders it and never computes slots itself.
 */
export function useAvailabilityPreview(params: PreviewParams | undefined) {
  return useQuery({
    queryKey: [
      'availability-preview',
      params?.eventTypeId,
      params?.from,
      params?.to,
      params?.tz,
      params?.duration,
    ],
    queryFn: params
      ? ({ signal }) =>
          apiClient.get<SlotsResponse>('/availability/preview', {
            query: { ...params },
            signal,
          })
      : skipToken,
  });
}
