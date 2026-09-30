import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  OverrideBulk,
  OverrideView,
  ScheduleCreate,
  ScheduleUpdate,
  WeeklyRule,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export interface ScheduleView {
  id: string;
  name: string;
  timeZone: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleSummary extends ScheduleView {
  ruleCount: number;
  usedBy: number;
}

export interface ScheduleDetail extends ScheduleView {
  rules: WeeklyRule[];
}

export const SCHEDULES_KEY = ['schedules'] as const;
export const scheduleKey = (id: string) => [...SCHEDULES_KEY, id] as const;
export const overridesKey = (id: string, from: string, to: string) =>
  [...SCHEDULES_KEY, id, 'overrides', from, to] as const;

const path = (id: string, suffix = '') => `/schedules/${encodeURIComponent(id)}${suffix}`;

export const schedulesQueryOptions = queryOptions({
  queryKey: SCHEDULES_KEY,
  queryFn: () => apiClient.get<ScheduleSummary[]>('/schedules'),
});

export const scheduleQueryOptions = (id: string) =>
  queryOptions({
    queryKey: scheduleKey(id),
    queryFn: () => apiClient.get<ScheduleDetail>(path(id)),
  });

export const overridesQueryOptions = (id: string, from: string, to: string) =>
  queryOptions({
    queryKey: overridesKey(id, from, to),
    queryFn: () => apiClient.get<OverrideView[]>(path(id, '/overrides'), { query: { from, to } }),
  });

/** Every schedule write can change names, defaults or counts in the list: refetch it. */
function useScheduleMutation<Input, Output>(send: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => queryClient.invalidateQueries({ queryKey: SCHEDULES_KEY, exact: true }),
  });
}

export const useCreateSchedule = () =>
  useScheduleMutation((input: ScheduleCreate) => apiClient.post<ScheduleView>('/schedules', input));

export function useUpdateSchedule(id: string) {
  const queryClient = useQueryClient();
  return useScheduleMutation(async (patch: ScheduleUpdate) => {
    const saved = await apiClient.patch<ScheduleView>(path(id), patch);
    queryClient.setQueryData(scheduleKey(id), (current: ScheduleDetail | undefined) =>
      current === undefined ? undefined : { ...current, ...saved },
    );
    return saved;
  });
}

export function useReplaceRules(id: string) {
  const queryClient = useQueryClient();
  return useScheduleMutation(async (rules: WeeklyRule[]) => {
    const saved = await apiClient.put<{ rules: WeeklyRule[] }>(path(id, '/rules'), { rules });
    queryClient.setQueryData(scheduleKey(id), (current: ScheduleDetail | undefined) =>
      current === undefined ? undefined : { ...current, rules: saved.rules },
    );
    return saved.rules;
  });
}

/** Exactly one schedule is the default, so every cached detail changes, not just the new one. */
export function useSetDefaultSchedule() {
  const queryClient = useQueryClient();
  return useScheduleMutation(async (id: string) => {
    const saved = await apiClient.post<ScheduleView>(path(id, '/default'));
    queryClient.setQueriesData<ScheduleDetail>(
      { queryKey: SCHEDULES_KEY, predicate: ({ queryKey }) => queryKey.length === 2 },
      (current) =>
        current === undefined ? undefined : { ...current, isDefault: current.id === id },
    );
    return saved;
  });
}

export const useDeleteSchedule = () =>
  useScheduleMutation((id: string) => apiClient.delete<undefined>(path(id)));

/** Override writes refetch every cached range of that schedule. */
function useOverrideMutation<Input, Output>(id: string, send: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...scheduleKey(id), 'overrides'] }),
  });
}

export const useBulkOverrides = (id: string) =>
  useOverrideMutation(id, (input: OverrideBulk) =>
    apiClient.post<OverrideView[]>(path(id, '/overrides/bulk'), input),
  );

export const useDeleteOverrides = (id: string) =>
  useOverrideMutation(id, (dates: string[]) =>
    apiClient.post<{ deleted: number }>(path(id, '/overrides/delete'), { dates }),
  );
