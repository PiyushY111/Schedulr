import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type {
  EmailAlertView,
  EmailStatsRow,
  EmailMessageDetail,
  EmailMessagesPage,
  SuppressionReasonValue,
  SuppressionsPage,
  SuppressionView,
  TestSendTemplate,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

const EMAIL_KEY = ['email-log'] as const;

/** What the list asks the API for (already resolved: instants, 3+ character search). */
export interface MessageFilters {
  status?: string;
  category?: string;
  q?: string;
  domain?: string;
  bookingId?: string;
  from?: string;
  to?: string;
}

export const messagesQuery = (filters: MessageFilters) =>
  infiniteQueryOptions({
    queryKey: [...EMAIL_KEY, 'messages', filters] as const,
    queryFn: ({ pageParam, signal }) =>
      apiClient.get<EmailMessagesPage>('/email/messages', {
        query: { ...filters, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const messageQuery = (id: string) =>
  queryOptions({
    queryKey: [...EMAIL_KEY, 'message', id] as const,
    queryFn: ({ signal }) =>
      apiClient.get<EmailMessageDetail>(`/email/messages/${encodeURIComponent(id)}`, { signal }),
  });

export const useMessageHeaders = (id: string) =>
  useQuery({
    queryKey: [...EMAIL_KEY, 'headers', id],
    queryFn: ({ signal }) =>
      apiClient.getText(`/email/messages/${encodeURIComponent(id)}/headers`, { signal }),
    staleTime: Infinity,
  });

export function useResend(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.post<{ queued: true; n: number }>(
        `/email/messages/${encodeURIComponent(id)}/resend`,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: EMAIL_KEY }),
  });
}

export const testTemplatesQuery = queryOptions({
  queryKey: [...EMAIL_KEY, 'test-templates'],
  queryFn: ({ signal }) =>
    apiClient.get<TestSendTemplate[]>('/email/test-send/templates', { signal }),
  staleTime: Infinity,
});

export const useTestSend = () =>
  useMutation({
    mutationFn: (body: { template: string; to?: string }) =>
      apiClient.post<{ queued: true; to: string }>('/email/test-send', body),
  });

export interface SuppressionFilters {
  q?: string;
  reason?: SuppressionReasonValue;
}

export const suppressionsQuery = (filters: SuppressionFilters) =>
  infiniteQueryOptions({
    queryKey: [...EMAIL_KEY, 'suppressions', filters] as const,
    queryFn: ({ pageParam, signal }) =>
      apiClient.get<SuppressionsPage>('/email/suppressions', {
        query: { ...filters, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export function useAddSuppression() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (email: string) =>
      apiClient.post<SuppressionView>('/email/suppressions', { email }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...EMAIL_KEY, 'suppressions'] }),
  });
}

export function useRemoveSuppression() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, confirmComplaint }: { id: string; confirmComplaint: boolean }) =>
      apiClient.delete<undefined>(`/email/suppressions/${encodeURIComponent(id)}`, {
        ...(confirmComplaint ? { query: { confirmComplaint: 'true' } } : {}),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...EMAIL_KEY, 'suppressions'] }),
  });
}

export const statsQuery = (from: string, to: string, groupBy: 'day' | 'provider') =>
  queryOptions({
    queryKey: [...EMAIL_KEY, 'stats', from, to, groupBy] as const,
    queryFn: ({ signal }) =>
      apiClient.get<EmailStatsRow[]>('/email/stats', { query: { from, to, groupBy }, signal }),
  });

/** Open alerts: the overview and the owner layout banner share this. */
export const openAlertsQuery = queryOptions({
  queryKey: [...EMAIL_KEY, 'alerts', 'open'] as const,
  queryFn: ({ signal }) =>
    apiClient.get<EmailAlertView[]>('/email/alerts', { query: { state: 'open' }, signal }),
  staleTime: 60_000,
});
