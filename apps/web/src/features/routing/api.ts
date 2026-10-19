import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  PublicRoutingForm,
  RoutingDestination,
  RoutingField,
  RoutingFormCreate,
  RoutingFormPatch,
  RoutingFormSummary,
  RoutingFormView,
  RoutingRuleCreate,
  RoutingRulePatch,
  RoutingStats,
  RoutingSubmit,
  RoutingTestResult,
} from '@scheduler/routing';
import type { BotCheck, PublicBotCheck } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import { env } from '../../lib/env.ts';

/** Phase 13 M4: the owner's routing forms. */
export const ROUTING_KEY = ['routing-forms'] as const;
export const routingFormKey = (id: string) => [...ROUTING_KEY, id] as const;
const path = (id: string) => `/routing-forms/${encodeURIComponent(id)}`;

export const routingFormsQuery = queryOptions({
  queryKey: ROUTING_KEY,
  queryFn: () => apiClient.get<RoutingFormSummary[]>('/routing-forms'),
});

export const routingFormQuery = (id: string) =>
  queryOptions({
    queryKey: routingFormKey(id),
    queryFn: () => apiClient.get<RoutingFormView>(path(id)),
  });

export const routingStatsQuery = (id: string) =>
  queryOptions({
    queryKey: [...routingFormKey(id), 'stats'] as const,
    queryFn: () => apiClient.get<RoutingStats>(`${path(id)}/stats`),
  });

/** A plain link: the browser streams the download with the session cookie. */
export const routingCsvUrl = (id: string) =>
  `${env.VITE_API_URL.replace(/\/+$/, '')}${path(id)}/submissions.csv`;

/** Every edit answers with the whole form: it replaces the cached copy. */
function useFormMutation<Input>(id: string, request: (input: Input) => Promise<RoutingFormView>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (form) => {
      queryClient.setQueryData(routingFormKey(id), form);
      void queryClient.invalidateQueries({ queryKey: ROUTING_KEY, exact: true });
    },
  });
}

export function useCreateRoutingForm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RoutingFormCreate) =>
      apiClient.post<RoutingFormView>('/routing-forms', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROUTING_KEY }),
  });
}

export const usePatchRoutingForm = (id: string) =>
  useFormMutation(id, (input: RoutingFormPatch) =>
    apiClient.patch<RoutingFormView>(path(id), input),
  );

export const useSaveFields = (id: string) =>
  useFormMutation(id, (fields: RoutingField[]) =>
    apiClient.put<RoutingFormView>(`${path(id)}/fields`, { fields }),
  );

export const useAddRule = (id: string) =>
  useFormMutation(id, (rule: RoutingRuleCreate) =>
    apiClient.post<RoutingFormView>(`${path(id)}/rules`, rule),
  );

export const usePatchRule = (id: string) =>
  useFormMutation(id, ({ ruleId, rule }: { ruleId: string; rule: RoutingRulePatch }) =>
    apiClient.patch<RoutingFormView>(`${path(id)}/rules/${encodeURIComponent(ruleId)}`, rule),
  );

export const useDeleteRule = (id: string) =>
  useFormMutation(id, (ruleId: string) =>
    apiClient.delete<RoutingFormView>(`${path(id)}/rules/${encodeURIComponent(ruleId)}`),
  );

export const useReorderRules = (id: string) =>
  useFormMutation(id, (ids: string[]) =>
    apiClient.put<RoutingFormView>(`${path(id)}/rules/order`, { ids }),
  );

export function useDeleteRoutingForm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<undefined>(path(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROUTING_KEY }),
  });
}

export const useTestRouting = (id: string) =>
  useMutation({
    mutationFn: (answers: Record<string, unknown>) =>
      apiClient.post<RoutingTestResult>(`${path(id)}/test`, { answers }),
  });

/** The public page. */
export const publicRoutingQuery = (username: string, slug: string) =>
  queryOptions({
    queryKey: ['public-routing', username, slug] as const,
    queryFn: () =>
      apiClient.get<{ form: PublicRoutingForm; botCheck?: PublicBotCheck }>(
        `/public/routing/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
      ),
    retry: false,
  });

export const useSubmitRouting = (username: string, slug: string) =>
  useMutation({
    mutationFn: async (input: RoutingSubmit & { bot?: BotCheck }) =>
      (
        await apiClient.post<{ target: RoutingDestination }>(
          `/public/routing/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
          input,
        )
      ).target,
  });
