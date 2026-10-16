import { CalendarCheck } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import type { CalendarCallbackError } from '@scheduler/shared';
import { Alert, Button, Card, CardContent, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { PageHeader } from '../../../components/page-header.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import {
  useIntegrations,
  useConnectGoogle,
  useDisconnect,
  useRefreshCalendars,
  useSetDestination,
  useUpdateCalendar,
  useUpdateCalendarSettings,
} from '../api.ts';

import { DestinationPicker } from './destination-picker.tsx';
import { GoogleAccountCard } from './google-account-card.tsx';
import { SyncStatus } from './sync-status.tsx';

const CALLBACK_MESSAGES: Record<CalendarCallbackError, string> = {
  access_denied: 'Google Calendar was not connected: access was not granted.',
  invalid_state: 'That connection attempt expired. Please try again.',
  session_mismatch: 'Please sign in again, then connect Google Calendar.',
  missing_scopes: 'Please allow all requested calendar permissions',
  exchange_failed: 'Google did not complete the connection. Please try again.',
  account_in_use: 'That Google account is already connected to another user.',
  provider_error: 'Google could not complete the request. Please try again in a moment.',
  not_configured: 'Google Calendar is not set up on this server yet.',
};

const isCallbackError = (value: string | null): value is CalendarCallbackError =>
  value !== null && value in CALLBACK_MESSAGES;

/** Reads `?connected` / `?error` once after Google's redirect, then removes them from the URL. */
function useConnectResult(): CalendarCallbackError | undefined {
  const [params, setParams] = useSearchParams();
  const connected = params.get('connected');
  const code = params.get('error');
  // Captured on the first render: the query string is cleaned right after.
  const [error] = React.useState(() => (isCallbackError(code) ? code : undefined));

  React.useEffect(() => {
    if (connected === null && code === null) return;
    if (connected === 'google') toast.success('Google Calendar connected');
    setParams({}, { replace: true });
  }, [connected, code, setParams]);

  return error;
}

function EmptyState({ onConnect, connecting }: { onConnect: () => void; connecting: boolean }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-accent text-primary">
          <CalendarCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-base font-semibold">Connect your Google Calendar</p>
        <p className="max-w-md text-sm text-muted-foreground">
          Busy events stop people booking over them, and new bookings are added to your calendar
          with a Google Meet link when you want one. We ask to see your calendar list and free/busy
          times, and to manage the events we create.
        </p>
        <Button onClick={onConnect} disabled={connecting}>
          Connect Google Calendar
        </Button>
      </CardContent>
    </Card>
  );
}

export function IntegrationsPage() {
  const integrations = useIntegrations();
  const connect = useConnectGoogle();
  const updateCalendar = useUpdateCalendar();
  const setDestination = useSetDestination();
  const updateSettings = useUpdateCalendarSettings();
  const refresh = useRefreshCalendars();
  const disconnect = useDisconnect();
  const callbackError = useConnectResult();

  const startConnect = () => {
    connect.mutate(undefined, { onError: (error) => toast.error(formErrorMessage(error)) });
  };
  const view = integrations.data;

  return (
    <div>
      <PageHeader
        title="Integrations"
        description="Connect calendars so busy time is respected and bookings land in them."
      />
      <div className="space-y-6">
        {callbackError !== undefined && (
          <Alert
            variant="destructive"
            className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <p>{CALLBACK_MESSAGES[callbackError]}</p>
            <Button type="button" size="sm" variant="outline" onClick={startConnect}>
              Try again
            </Button>
          </Alert>
        )}
        {integrations.isPending ? (
          <div role="status" aria-label="Loading integrations">
            <Skeleton className="h-48 w-full rounded-xl" />
          </div>
        ) : integrations.isError || view === undefined ? (
          <FormAlert message={formErrorMessage(integrations.error)} />
        ) : !view.available ? (
          <Alert>Google Calendar is not configured on this server yet.</Alert>
        ) : view.connections.length === 0 ? (
          <EmptyState onConnect={startConnect} connecting={connect.isPending} />
        ) : (
          <>
            <SyncStatus
              view={view}
              refreshing={refresh.isPending}
              onRefresh={() => {
                refresh.mutate(undefined, {
                  onSuccess: () => toast.success('Refresh started'),
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            />
            {view.connections.map((connection) => (
              <GoogleAccountCard
                key={connection.id}
                connection={connection}
                connecting={connect.isPending}
                onReconnect={startConnect}
                onDisconnect={() => {
                  disconnect.mutate(connection.id, {
                    onSuccess: () => toast.success(`Disconnected ${connection.email}`),
                    onError: (error) => toast.error(formErrorMessage(error)),
                  });
                }}
                onChangeCalendar={(calendar, patch) => {
                  updateCalendar.mutate(
                    { calendar, patch },
                    {
                      onError: () =>
                        toast.error(`Could not update ${calendar.name}. Please try again.`),
                    },
                  );
                }}
              />
            ))}
            <Card>
              <CardContent className="pt-6">
                <DestinationPicker
                  view={view}
                  saving={setDestination.isPending}
                  onSelect={(calendarId) => {
                    setDestination.mutate(calendarId, {
                      onError: (error) => toast.error(formErrorMessage(error)),
                    });
                  }}
                  onInvitesChange={(googleSendsInvites) => {
                    updateSettings.mutate(googleSendsInvites, {
                      onError: (error) => toast.error(formErrorMessage(error)),
                    });
                  }}
                />
              </CardContent>
            </Card>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={startConnect}
                disabled={connect.isPending}
              >
                Connect another Google account
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
