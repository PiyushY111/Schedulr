import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { CalendarPatch, CalendarView, IntegrationsView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

export const INTEGRATIONS_KEY = ['integrations'] as const;

const FIRST_IMPORT_POLL_MS = 3_000;
const FIRST_IMPORT_MAX_MS = 2 * 60_000;

/** A calendar that blocks time but has never been imported: the first import is running. */
const importing = (view: IntegrationsView | undefined) =>
  view?.connections.some((c) =>
    c.calendars.some((cal) => cal.checkConflicts && cal.lastSyncedAt === null),
  ) ?? false;

export const integrationsQueryOptions = queryOptions({
  queryKey: INTEGRATIONS_KEY,
  queryFn: () => apiClient.get<IntegrationsView>('/integrations'),
  // Poll every 3 s while a first import runs, for at most 2 minutes after the data was loaded.
  refetchInterval: (query) =>
    importing(query.state.data) &&
    query.state.dataUpdateCount * FIRST_IMPORT_POLL_MS < FIRST_IMPORT_MAX_MS
      ? FIRST_IMPORT_POLL_MS
      : false,
});

/** Leaving the app for Google's consent screen (a seam for tests: jsdom can't navigate). */
export const browser = {
  assign: (url: string) => {
    window.location.assign(url);
  },
};

export function useConnectGoogle() {
  return useMutation({
    mutationFn: () => apiClient.post<{ authorizeUrl: string }>('/integrations/google/connect'),
    onSuccess: ({ authorizeUrl }) => {
      browser.assign(authorizeUrl);
    },
  });
}

function replaceCalendar(view: IntegrationsView, calendar: CalendarView): IntegrationsView {
  return {
    ...view,
    connections: view.connections.map((connection) => ({
      ...connection,
      calendars: connection.calendars.map((current) =>
        current.id === calendar.id ? calendar : current,
      ),
    })),
  };
}

interface Snapshot {
  previous: IntegrationsView | undefined;
}

/** The calendar as it will be once the patch is saved (unsent fields keep their value). */
const withPatch = (calendar: CalendarView, patch: CalendarPatch): CalendarView => ({
  ...calendar,
  checkConflicts: patch.checkConflicts ?? calendar.checkConflicts,
  ignoreFree: patch.ignoreFree ?? calendar.ignoreFree,
  ignoreAllDay: patch.ignoreAllDay ?? calendar.ignoreAllDay,
  ignoreDeclined: patch.ignoreDeclined ?? calendar.ignoreDeclined,
});

/** Toggles apply at once and roll back if the server refuses. */
export function useUpdateCalendar() {
  const queryClient = useQueryClient();
  return useMutation<
    CalendarView,
    Error,
    { calendar: CalendarView; patch: CalendarPatch },
    Snapshot
  >({
    mutationFn: ({ calendar, patch }) =>
      apiClient.patch<CalendarView>(
        `/integrations/calendars/${encodeURIComponent(calendar.id)}`,
        patch,
      ),
    onMutate: async ({ calendar, patch }) => {
      await queryClient.cancelQueries({ queryKey: INTEGRATIONS_KEY });
      const previous = queryClient.getQueryData<IntegrationsView>(INTEGRATIONS_KEY);
      if (previous !== undefined) {
        queryClient.setQueryData(
          INTEGRATIONS_KEY,
          replaceCalendar(previous, withPatch(calendar, patch)),
        );
      }
      return { previous };
    },
    onError: (_error, _input, snapshot) => {
      queryClient.setQueryData(INTEGRATIONS_KEY, snapshot?.previous);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(INTEGRATIONS_KEY, (view: IntegrationsView | undefined) =>
        view === undefined ? undefined : replaceCalendar(view, saved),
      );
    },
  });
}

export function useSetDestination() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (calendarId: string) =>
      apiClient.put<IntegrationsView>('/integrations/destination', { calendarId }),
    onSuccess: (view) => {
      queryClient.setQueryData(INTEGRATIONS_KEY, view);
    },
  });
}

export function useUpdateCalendarSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (googleSendsInvites: boolean) =>
      apiClient.patch<{ googleSendsInvites: boolean }>('/integrations/settings', {
        googleSendsInvites,
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(INTEGRATIONS_KEY, (view: IntegrationsView | undefined) =>
        view === undefined ? undefined : { ...view, settings },
      );
    },
  });
}

export function useRefreshCalendars() {
  return useMutation({
    mutationFn: () => apiClient.post<{ enqueued: number }>('/integrations/refresh'),
  });
}

export function useDisconnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete<undefined>(`/integrations/connections/${encodeURIComponent(connectionId)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INTEGRATIONS_KEY }),
  });
}
