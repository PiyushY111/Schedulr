import { useQuery } from '@tanstack/react-query';

import type { RescheduleRequestView } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

/** Phase 10 M3 (D2): the owner's "pick a new time" link (`?rescheduleRequest=`), if any. */
export const useRescheduleRequest = (token: string | null) =>
  useQuery({
    queryKey: ['reschedule-request', token],
    queryFn: ({ signal }) =>
      apiClient.get<RescheduleRequestView>(
        `/public/reschedule-requests/${encodeURIComponent(token ?? '')}`,
        { signal },
      ),
    enabled: token !== null && token !== '',
    retry: false,
    staleTime: Infinity,
  });
