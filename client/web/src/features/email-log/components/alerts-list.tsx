import { AlertTriangle, CheckCircle2 } from 'lucide-react';

import type { EmailAlertView } from '@scheduler/shared';
import { Badge } from '@scheduler/ui';

import { formatStamp } from '../lib/format.ts';
import type { Display } from '../lib/format.ts';

/** Open delivery alerts, critical first, each with what to do (docs/runbooks/alerts.md). */
export function AlertsList({
  alerts,
  display,
}: {
  alerts: readonly EmailAlertView[];
  display: Display;
}) {
  return (
    <section aria-labelledby="email-alerts" className="space-y-3">
      <h3 id="email-alerts" className="text-lg font-semibold tracking-tight">
        Alerts
      </h3>
      {alerts.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 aria-hidden className="size-4" /> No delivery problems right now.
        </p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((alert) => (
            <li key={alert.id} className="rounded-lg border p-3">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <AlertTriangle aria-hidden className="size-4" />
                {alert.title}
                <Badge variant={alert.severity === 'CRITICAL' ? 'destructive' : 'outline'}>
                  {alert.severity === 'CRITICAL' ? 'Critical' : 'Warning'}
                </Badge>
              </p>
              <p className="mt-1 text-sm">{alert.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Since {formatStamp(alert.openedAt, display)}
                {alert.runbook !== null && (
                  <>
                    {' · What to do: '}
                    <code>{`docs/runbooks/alerts.md#${alert.runbook}`}</code>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
