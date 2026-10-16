import * as React from 'react';

import type { CalendarConnectionView, CalendarPatch, CalendarView } from '@scheduler/shared';
import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
} from '@scheduler/ui';

import { CalendarRow } from './calendar-row.tsx';

interface GoogleAccountCardProps {
  connection: CalendarConnectionView;
  connecting: boolean;
  onReconnect: () => void;
  onDisconnect: () => void;
  onChangeCalendar: (calendar: CalendarView, patch: CalendarPatch) => void;
}

export function GoogleAccountCard({
  connection,
  connecting,
  onReconnect,
  onDisconnect,
  onChangeCalendar,
}: GoogleAccountCardProps) {
  const [confirming, setConfirming] = React.useState(false);
  const headingId = `connection-${connection.id}`;
  const broken = connection.status === 'NEEDS_RECONNECT';
  return (
    <Card>
      <section aria-labelledby={headingId}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <div className="flex items-center gap-2">
            <h2 id={headingId} className="font-semibold">
              {connection.email}
            </h2>
            {broken ? (
              <Badge variant="outline" className="border-destructive text-destructive">
                Needs reconnecting
              </Badge>
            ) : (
              <Badge variant="secondary">Connected</Badge>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Disconnect ${connection.email}`}
            onClick={() => {
              setConfirming(true);
            }}
          >
            Disconnect
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {broken && (
            <Alert
              variant="destructive"
              className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p>Google access expired or was revoked</p>
              <Button type="button" size="sm" disabled={connecting} onClick={onReconnect}>
                Reconnect
              </Button>
            </Alert>
          )}
          <p className="text-sm text-muted-foreground">
            Choose which calendars block time on your booking pages.
          </p>
          <ul className="divide-y">
            {connection.calendars.map((calendar) => (
              <CalendarRow
                key={calendar.id}
                calendar={calendar}
                disabled={broken}
                onChange={(patch) => {
                  onChangeCalendar(calendar, patch);
                }}
              />
            ))}
          </ul>
        </CardContent>
      </section>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {connection.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Busy times from this account are removed from your availability, and new bookings are
              no longer added to its calendars.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onDisconnect}>Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
