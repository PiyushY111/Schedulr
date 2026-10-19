import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { PublicApprovalView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

const path = (token: string) => `/public/approvals/${encodeURIComponent(token)}`;

/** Phase 12 M2: what an approve/decline link would do (reading it changes nothing). */
export const approvalQuery = (token: string) =>
  queryOptions({
    queryKey: ['approval', token],
    queryFn: ({ signal }) => apiClient.get<PublicApprovalView>(path(token), { signal }),
    retry: false,
  });

/** The confirm button: the link's action, once. */
export function useActOnApproval(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { reason?: string }) =>
      apiClient.post<PublicApprovalView>(path(token), input),
    onSuccess: (view) => {
      queryClient.setQueryData(approvalQuery(token).queryKey, view);
    },
  });
}
