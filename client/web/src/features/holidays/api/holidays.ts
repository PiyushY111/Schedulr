import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  HolidayCountryChoice,
  HolidayCountryOption,
  HolidayImport,
  HolidayImportResult,
  HolidayPreviewItem,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { invalidateAvailabilityViews } from '../../../lib/availability-queries.ts';
import { SCHEDULES_KEY } from '../../availability/api/schedules.ts';

export const HOLIDAYS_KEY = ['holidays'] as const;

/** The holiday data's countries never change while the app runs (pinned package). */
export const holidayCountriesQueryOptions = queryOptions({
  queryKey: [...HOLIDAYS_KEY, 'countries'],
  queryFn: () => apiClient.get<HolidayCountryOption[]>('/holidays/countries'),
  staleTime: Number.POSITIVE_INFINITY,
});

/** The country the owner last imported (the dialog's default). */
export const holidayCountryQueryOptions = queryOptions({
  queryKey: [...HOLIDAYS_KEY, 'country'],
  queryFn: () => apiClient.get<HolidayCountryChoice>('/holidays/country'),
});

export const holidayPreviewQueryOptions = (country: string, year: number) =>
  queryOptions({
    queryKey: [...HOLIDAYS_KEY, 'preview', country, year],
    queryFn: ({ signal }) =>
      apiClient.get<HolidayPreviewItem[]>('/holidays/preview', {
        query: { country, year },
        signal,
      }),
  });

/** Holidays are date overrides: the schedules' overrides and every slot view change. */
function useSettle() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: HOLIDAYS_KEY }),
      queryClient.invalidateQueries({ queryKey: SCHEDULES_KEY }),
      invalidateAvailabilityViews(queryClient),
    ]);
}

export function useImportHolidays() {
  const settle = useSettle();
  return useMutation({
    mutationFn: (input: HolidayImport) =>
      apiClient.post<HolidayImportResult>('/holidays/import', input),
    onSettled: settle,
  });
}

export function useRemoveHolidays() {
  const settle = useSettle();
  return useMutation({
    mutationFn: ({ country, year }: { country: string; year: number }) =>
      apiClient.delete<{ deleted: number }>('/holidays', { query: { country, year } }),
    onSettled: settle,
  });
}
