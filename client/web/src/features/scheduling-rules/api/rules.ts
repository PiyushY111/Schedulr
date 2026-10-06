import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  GlobalRule,
  GlobalRuleCreate,
  GlobalRulePatch,
  GlobalRulePreview,
  GlobalRuleView,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { invalidateAvailabilityViews } from '../../../lib/availability-queries.ts';

export const GLOBAL_RULES_KEY = ['global-rules'] as const;

export const globalRulesQueryOptions = queryOptions({
  queryKey: GLOBAL_RULES_KEY,
  queryFn: () => apiClient.get<GlobalRuleView[]>('/global-rules'),
});

export const useGlobalRules = () => useQuery(globalRulesQueryOptions);

/** After any rule write: the list, and every view of the slots it changes. */
function useSettle() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: GLOBAL_RULES_KEY }),
      invalidateAvailabilityViews(queryClient),
    ]);
}

export function useCreateRule() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (input: GlobalRuleCreate) => apiClient.post<GlobalRuleView>('/global-rules', input),
    onSettled: settle,
  });
}

export function useUpdateRule() {
  const settle = useSettle();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: GlobalRulePatch }) =>
      apiClient.patch<GlobalRuleView>(`/global-rules/${encodeURIComponent(id)}`, patch),
    onSettled: settle,
  });
}

/**
 * Turning a rule on or off: the card flips at once (optimistic) and flips back if the server
 * refuses.
 */
export function useToggleRule() {
  const queryClient = useQueryClient();
  const settle = useSettle();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patch<GlobalRuleView>(`/global-rules/${encodeURIComponent(id)}`, { active }),
    onMutate: async ({ id, active }) => {
      await queryClient.cancelQueries({ queryKey: GLOBAL_RULES_KEY });
      const previous = queryClient.getQueryData<GlobalRuleView[]>(GLOBAL_RULES_KEY);
      queryClient.setQueryData<GlobalRuleView[]>(GLOBAL_RULES_KEY, (rules) =>
        rules?.map((rule) => (rule.id === id ? { ...rule, active } : rule)),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(GLOBAL_RULES_KEY, context.previous);
      }
    },
    onSettled: settle,
  });
}

export function useDeleteRule() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<undefined>(`/global-rules/${encodeURIComponent(id)}`),
    onSettled: settle,
  });
}

/**
 * "This removes N slots in the next 14 days". Keyed by the rule itself, so an unchanged form
 * reuses the answer; `rule` undefined (invalid or unchanged input) asks nothing.
 */
export function useRulePreview(rule: GlobalRule | undefined) {
  return useQuery({
    queryKey: [...GLOBAL_RULES_KEY, 'preview', rule],
    queryFn: ({ signal }) =>
      apiClient.post<GlobalRulePreview>('/global-rules/preview', rule, { signal }),
    enabled: rule !== undefined,
    staleTime: 60_000,
  });
}
