import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '../../lib/api-client.ts';

export interface UnsubscribeView {
  /** Masked, e.g. `s***@example.org`. */
  email: string;
  scope: 'REMINDER';
}

const base = (token: string) => `/email/unsubscribe/${encodeURIComponent(token)}`;

export const unsubscribeQuery = (token: string) =>
  queryOptions({
    queryKey: ['unsubscribe', token] as const,
    queryFn: ({ signal }) => apiClient.get<UnsubscribeView>(base(token), { signal }),
    retry: false,
  });

export function useUnsubscribe(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<UnsubscribeView & { unsubscribed: true }>(base(token), {}),
    onSuccess: (view) => {
      queryClient.setQueryData(unsubscribeQuery(token).queryKey, view);
    },
  });
}
