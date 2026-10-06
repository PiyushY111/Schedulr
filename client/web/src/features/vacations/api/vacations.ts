import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { VacationCreate, VacationCreated, VacationView } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { invalidateAvailabilityViews } from '../../../lib/availability-queries.ts';

export const VACATIONS_KEY = ['vacations'] as const;

export const vacationsQueryOptions = queryOptions({
  queryKey: VACATIONS_KEY,
  queryFn: () => apiClient.get<VacationView[]>('/vacations'),
});

/** A vacation closes every slot in its range: the list and every slot view refresh. */
function useSettle() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: VACATIONS_KEY }),
      invalidateAvailabilityViews(queryClient),
    ]);
}

export function useCreateVacation() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (input: VacationCreate) => apiClient.post<VacationCreated>('/vacations', input),
    onSettled: settle,
  });
}

export function useDeleteVacation() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<undefined>(`/vacations/${encodeURIComponent(id)}`),
    onSettled: settle,
  });
}
