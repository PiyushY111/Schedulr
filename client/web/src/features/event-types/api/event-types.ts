import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  EventSettings,
  EventTypeCreate,
  EventTypeUpdate,
  EventTypeView,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export const EVENT_TYPES_KEY = ['event-types'] as const;
export const eventTypeKey = (id: string) => [...EVENT_TYPES_KEY, id] as const;
export const eventSettingsKey = (id: string) => [...EVENT_TYPES_KEY, id, 'settings'] as const;

const byPosition = (items: readonly EventTypeView[]) =>
  [...items].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));

export const eventTypesQueryOptions = queryOptions({
  queryKey: EVENT_TYPES_KEY,
  queryFn: async () => byPosition(await apiClient.get<EventTypeView[]>('/event-types')),
});

export const eventTypeQueryOptions = (id: string) =>
  queryOptions({
    queryKey: eventTypeKey(id),
    queryFn: () => apiClient.get<EventTypeView>(`/event-types/${encodeURIComponent(id)}`),
  });

export const eventSettingsQueryOptions = (id: string) =>
  queryOptions({
    queryKey: eventSettingsKey(id),
    queryFn: () => apiClient.get<EventSettings>(`/event-types/${encodeURIComponent(id)}/settings`),
  });

const path = (id: string, suffix = '') => `/event-types/${encodeURIComponent(id)}${suffix}`;

/** Keeps the list and the single-item cache in step with a saved event type. */
function useRemember() {
  const queryClient = useQueryClient();
  return (saved: EventTypeView) => {
    const { settings, ...eventType } = saved;
    queryClient.setQueryData(eventTypeKey(saved.id), (current: EventTypeView | undefined) => ({
      ...current,
      ...eventType,
      ...(settings === undefined ? {} : { settings }),
    }));
    if (settings !== undefined) queryClient.setQueryData(eventSettingsKey(saved.id), settings);
    queryClient.setQueryData(EVENT_TYPES_KEY, (items: EventTypeView[] | undefined) =>
      items === undefined
        ? undefined
        : byPosition([...items.filter((item) => item.id !== saved.id), eventType]),
    );
  };
}

export function useCreateEventType() {
  const remember = useRemember();
  return useMutation({
    mutationFn: (input: EventTypeCreate) => apiClient.post<EventTypeView>('/event-types', input),
    onSuccess: remember,
  });
}

export function useUpdateEventType(id: string) {
  const remember = useRemember();
  return useMutation({
    mutationFn: (patch: EventTypeUpdate) => apiClient.patch<EventTypeView>(path(id), patch),
    onSuccess: remember,
  });
}

export function useDuplicateEventType() {
  const remember = useRemember();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<EventTypeView>(path(id, '/duplicate')),
    onSuccess: remember,
  });
}

export function useSaveEventSettings(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: EventSettings) =>
      apiClient.put<EventSettings>(path(id, '/settings'), settings),
    // The editor reads settings from the event type, so both caches must hold the saved copy.
    onSuccess: (saved) => {
      queryClient.setQueryData(eventSettingsKey(id), saved);
      queryClient.setQueryData(eventTypeKey(id), (current: EventTypeView | undefined) =>
        current === undefined ? undefined : { ...current, settings: saved },
      );
    },
  });
}

interface Snapshot {
  previous: EventTypeView[] | undefined;
}

/** Optimistic list edit: apply now, restore the snapshot if the server says no. */
function useOptimisticList<Input>(
  send: (input: Input) => Promise<unknown>,
  apply: (items: EventTypeView[], input: Input) => EventTypeView[],
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, Input, Snapshot>({
    mutationFn: send,
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: EVENT_TYPES_KEY });
      const previous = queryClient.getQueryData<EventTypeView[]>(EVENT_TYPES_KEY);
      if (previous !== undefined) queryClient.setQueryData(EVENT_TYPES_KEY, apply(previous, input));
      return { previous };
    },
    onError: (_error, _input, snapshot) => {
      queryClient.setQueryData(EVENT_TYPES_KEY, snapshot?.previous);
    },
  });
}

export const useSetEventTypeActive = () =>
  useOptimisticList(
    ({ id, active }: { id: string; active: boolean }) =>
      apiClient.patch<EventTypeView>(path(id, '/active'), { active }),
    (items, { id, active }) => items.map((item) => (item.id === id ? { ...item, active } : item)),
  );

export const useDeleteEventType = () =>
  useOptimisticList(
    (id: string) => apiClient.delete<undefined>(path(id)),
    (items, id) => items.filter((item) => item.id !== id),
  );

export const useReorderEventTypes = () =>
  useOptimisticList(
    (ids: string[]) => apiClient.put<EventTypeView[]>('/event-types/order', { ids }),
    (items, ids) =>
      ids.flatMap((id, position) => {
        const item = items.find((candidate) => candidate.id === id);
        return item === undefined ? [] : [{ ...item, position }];
      }),
  );
