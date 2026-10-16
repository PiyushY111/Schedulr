import type { EmailEventView } from '@scheduler/shared';

import { formatRelative, formatStamp } from '../lib/format.ts';
import type { Display } from '../lib/format.ts';
import { approximateReasonLabel, eventLabel } from '../lib/labels.ts';

const str = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null;

/** The detail lines worth showing (SMTP code, MX, next attempt, DSN status, tracking source). */
function facts(event: EmailEventView, display: Display): [string, string][] {
  const detail = event.detail ?? {};
  const next = str(detail.nextAttemptAt);
  const rows: [string, string | null][] = [
    ['SMTP code', str(detail.smtpCode)],
    ['Status code', str(detail.enhancedStatus)],
    ['Mail server', str(detail.mxHost)],
    ['Next attempt', next === null ? null : formatStamp(next, display)],
    // Phase 10 M8: an open/click that was probably not the recipient.
    [
      'Likely',
      detail.approximate === true ? approximateReasonLabel(str(detail.reason) ?? '') : null,
    ],
  ];
  return rows.filter((row): row is [string, string] => row[1] !== null);
}

/** The message's delivery history, oldest first, as an ordered list. */
export function Timeline({
  events,
  display,
}: {
  events: readonly EmailEventView[];
  display: Display;
}) {
  if (events.length === 0) return <p className="text-sm text-muted-foreground">No events yet.</p>;
  return (
    <ol aria-label="Delivery timeline" className="space-y-4 border-l pl-6">
      {events.map((event) => {
        const lines = facts(event, display);
        return (
          <li key={event.id} className="relative">
            <span
              aria-hidden
              className="absolute -left-[1.85rem] top-1.5 size-2.5 rounded-full bg-primary"
            />
            <h2 className="text-sm font-semibold">{eventLabel(event.type)}</h2>
            <p className="text-xs text-muted-foreground">
              <time dateTime={event.at}>{formatStamp(event.at, display)}</time> ·{' '}
              {formatRelative(event.at, display.locale)}
            </p>
            {event.summary && <p className="mt-1 break-words text-sm">{event.summary}</p>}
            {lines.length > 0 && (
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
                {lines.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-all">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}
