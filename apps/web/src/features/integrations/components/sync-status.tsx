import * as React from 'react';

import type { IntegrationsView } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { now } from '../../../lib/clock.ts';
import { fromIsoUtc } from '../../../lib/time.ts';

const MINUTE_MS = 60_000;
const COOLDOWN_MS = 30_000;
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function ago(ms: number): string {
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48
    ? relative.format(-hours, 'hour')
    : relative.format(-Math.round(hours / 24), 'day');
}

/** The oldest import among calendars that block time, plus "Refresh now". */
export function SyncStatus({
  view,
  onRefresh,
  refreshing,
}: {
  view: IntegrationsView;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  const [coolingDown, setCoolingDown] = React.useState(false);

  React.useEffect(() => {
    const timer = setInterval(tick, MINUTE_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);

  React.useEffect(() => {
    if (!coolingDown) return;
    const timer = setTimeout(() => {
      setCoolingDown(false);
    }, COOLDOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [coolingDown]);

  const conflictCalendars = view.connections
    .filter((connection) => connection.status === 'ACTIVE')
    .flatMap((connection) => connection.calendars.filter((calendar) => calendar.checkConflicts));
  if (conflictCalendars.length === 0) return null;
  const pending = conflictCalendars.some((calendar) => calendar.lastSyncedAt === null);
  const oldest = Math.min(
    ...conflictCalendars.flatMap((calendar) =>
      calendar.lastSyncedAt === null
        ? []
        : [fromIsoUtc(calendar.lastSyncedAt.replace(/\.\d{3}Z$/, 'Z'))],
    ),
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {pending ? 'Importing your busy times…' : `Last synced ${ago(now() - oldest)}`}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={refreshing || coolingDown}
        onClick={() => {
          setCoolingDown(true);
          onRefresh();
        }}
      >
        Refresh now
      </Button>
    </div>
  );
}
