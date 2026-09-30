import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import type { CalendarPatch, CalendarView, IntegrationsView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import { now } from '../../lib/clock.ts';

export const INTEGRATIONS_KEY = ['integrations'] as const;

const FIRST_IMPORT_POLL_MS = 3_000;
const FIRST_IMPORT_MAX_MS = 2 * 60_000;

/**
 * A first import is running: an ACTIVE connection whose calendar list hasn't arrived yet (just
 * back from Google), or a calendar that blocks time but was never imported.
 */
export const isFirstImportRunning = (view: IntegrationsView | undefined): boolean =>
  view?.connections.some(
    (connection) =>
      connection.status === 'ACTIVE' &&
      (connection.calendars.length === 0 ||
        connection.calendars.some((cal) => cal.checkConflicts && cal.lastSyncedAt === null)),
  ) ?? false;

/** Poll every 3 s, for at most 2 minutes from when the first import was first seen. */
export const firstImportDelay = (startedAt: number, at: number): number | false =>
  at - startedAt < FIRST_IMPORT_MAX_MS ? FIRST_IMPORT_POLL_MS : false;

export const integrationsQueryOptions = queryOptions({
  queryKey: INTEGRATIONS_KEY,
  queryFn: () => apiClient.get<IntegrationsView>('/integrations'),
});

/** The integrations view, refetched while a first import runs (see `firstImportDelay`). */
export function useIntegrations() {
  const startedAt = React.useRef<number | undefined>(undefined);
  return useQuery({
    ...integrationsQueryOptions,
    refetchInterval: (query) => {
      if (!isFirstImportRunning(query.state.data)) {
        startedAt.current = undefined;
        return false;
      }
      startedAt.current ??= now();
      return firstImportDelay(startedAt.current, now());
    },
  });
}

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
