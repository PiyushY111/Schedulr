import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  DkimRotationView,
  DmarcSummaryView,
  DomainChecksView,
  DomainRecordView,
  EmailDomainView,
  MtaStsUpdate,
  MtaStsView,
  WarmupSchedule,
  WarmupView,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

/** Phase 10 M9/M10: Email → Domain. */
const KEY = ['email-domains'] as const;
const base = (id: string) => `/email/domains/${id}`;

export const domainsQuery = queryOptions({
  queryKey: KEY,
  queryFn: ({ signal }) => apiClient.get<EmailDomainView[]>('/email/domains', { signal }),
});

export const recordsQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, id, 'records'] as const,
    queryFn: ({ signal }) => apiClient.get<DomainRecordView[]>(`${base(id)}/records`, { signal }),
    retry: false,
  });

export const checksQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, id, 'checks'] as const,
    queryFn: ({ signal }) => apiClient.get<DomainChecksView>(`${base(id)}/checks`, { signal }),
  });

export const dmarcQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, id, 'dmarc'] as const,
    queryFn: ({ signal }) =>
      apiClient.get<DmarcSummaryView>(`${base(id)}/dmarc`, { query: { days: 30 }, signal }),
  });

export const warmupQuery = (id: string) =>
  queryOptions({
    queryKey: [...KEY, id, 'warmup'] as const,
    queryFn: ({ signal }) => apiClient.get<WarmupView>(`${base(id)}/warmup`, { signal }),
  });

/** Every mutation refreshes the whole domain (keys, records and checks move together). */
function useDomainMutation<T, V>(id: string, run: (variables: V) => Promise<T>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export const useRecheck = (id: string) =>
  useDomainMutation(id, () => apiClient.post<{ queued: boolean }>(`${base(id)}/checks`));

export const useRotateDkim = (id: string) =>
  useDomainMutation(id, () => apiClient.post<DkimRotationView>(`${base(id)}/dkim/rotate`));

export const useCancelRotation = (id: string) =>
  useDomainMutation(id, () => apiClient.post<undefined>(`${base(id)}/dkim/rotate/cancel`));

export const useSetMtaSts = (id: string) =>
  useDomainMutation(id, (body: MtaStsUpdate) =>
    apiClient.post<MtaStsView>(`${base(id)}/mta-sts`, body),
  );

export const useSetWarmup = (id: string) =>
  useDomainMutation(id, (schedule: WarmupSchedule) =>
    apiClient.put<WarmupView>(`${base(id)}/warmup`, { schedule }),
  );
