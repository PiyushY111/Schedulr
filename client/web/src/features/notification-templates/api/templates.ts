import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  NotificationTemplateView,
  NotificationTrigger,
  TemplateDefaultView,
  TemplatePreview,
  TemplatePreviewRequest,
  TemplateSlot,
  TemplatesOverview,
  TemplateUpsert,
  TemplateVariableView,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

const BASE = '/notification-templates';
export const TEMPLATES_KEY = ['notification-templates'] as const;

const scope = (eventTypeId: string | undefined) =>
  eventTypeId === undefined ? undefined : { eventTypeId };

const slotPath = ({ trigger, audience }: TemplateSlot) =>
  `${BASE}/${encodeURIComponent(trigger)}/${encodeURIComponent(audience)}`;

export const templatesOverviewQuery = (eventTypeId?: string) =>
  queryOptions({
    queryKey: [...TEMPLATES_KEY, 'overview', eventTypeId ?? null],
    queryFn: ({ signal }) =>
      apiClient.get<TemplatesOverview>(BASE, { signal, query: scope(eventTypeId) }),
  });

export const useTemplatesOverview = (eventTypeId?: string) =>
  useQuery(templatesOverviewQuery(eventTypeId));

export const useTemplateDefault = (slot: TemplateSlot) =>
  useQuery({
    queryKey: [...TEMPLATES_KEY, 'default', slot.trigger, slot.audience],
    queryFn: ({ signal }) =>
      apiClient.get<TemplateDefaultView>(`${BASE}/defaults/${slot.trigger}/${slot.audience}`, {
        signal,
      }),
    staleTime: Infinity,
  });

export const useTemplateVariables = (trigger: NotificationTrigger, eventTypeId?: string) =>
  useQuery({
    queryKey: [...TEMPLATES_KEY, 'variables', trigger, eventTypeId ?? null],
    queryFn: ({ signal }) =>
      apiClient.get<TemplateVariableView[]>(`${BASE}/variables/${trigger}`, {
        signal,
        query: scope(eventTypeId),
      }),
    staleTime: 5 * 60_000,
  });

/** The live preview; `request` undefined (nothing typed yet) asks nothing. */
export const useTemplatePreview = (request: TemplatePreviewRequest | undefined) =>
  useQuery({
    queryKey: [...TEMPLATES_KEY, 'preview', request],
    queryFn: ({ signal }) =>
      apiClient.post<TemplatePreview>(`${BASE}/preview`, request, { signal }),
    enabled: request !== undefined,
    placeholderData: (previous) => previous,
    staleTime: 60_000,
  });

function useSettle() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [...TEMPLATES_KEY, 'overview'] });
}

export function useSaveTemplate(slot: TemplateSlot, eventTypeId: string | undefined) {
  const settle = useSettle();
  return useMutation({
    mutationFn: (content: TemplateUpsert) =>
      apiClient.put<NotificationTemplateView>(slotPath(slot), content, {
        query: scope(eventTypeId),
      }),
    onSettled: settle,
  });
}

export function useResetTemplate(slot: TemplateSlot, eventTypeId: string | undefined) {
  const settle = useSettle();
  return useMutation({
    mutationFn: () => apiClient.delete<undefined>(slotPath(slot), { query: scope(eventTypeId) }),
    onSettled: settle,
  });
}
