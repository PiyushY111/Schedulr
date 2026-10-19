import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';

import type { RoutingFormView } from '@scheduler/routing';
import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { routingCsvUrl, routingStatsQuery } from '../api.ts';
import { ruleName } from '../model.ts';

const TARGET_TYPE_LABELS = {
  EVENT_TYPE: 'Event',
  EXTERNAL_URL: 'Website',
  MESSAGE: 'Message',
} as const;

const percent = (value: number) => `${String(Math.round(value * 100))}%`;

/** Phase 13 M4: submissions per rule and target, bookings from them, and the CSV. */
export function StatsPanel({ form }: { form: RoutingFormView }) {
  const stats = useQuery(routingStatsQuery(form.id));
  const eventTypes = useQuery(eventTypesQueryOptions);
  if (stats.isError) return <FormAlert message={formErrorMessage(stats.error)} />;
  if (stats.data === undefined) {
    return (
      <div role="status" aria-label="Loading stats">
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  const { total, booked, conversion, rows } = stats.data;
  const eventTitle = (id: string | null) =>
    eventTypes.data?.find((event) => event.id === id)?.title ?? 'Event';
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Submissions</dt>
          <dd className="text-2xl font-semibold">{total}</dd>
        </div>
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Booked</dt>
          <dd className="text-2xl font-semibold">{booked}</dd>
        </div>
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Sent to an event → booked</dt>
          <dd className="text-2xl font-semibold">{percent(conversion)}</dd>
        </div>
      </dl>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No submissions yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Submissions per rule and target</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Target</th>
              <th scope="col">Submissions</th>
              <th scope="col">Booked</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.ruleId ?? 'fallback'}-${row.targetType}-${row.eventTypeId ?? ''}`}>
                <td>{ruleName(row.position)}</td>
                <td>
                  {row.targetType === 'EVENT_TYPE'
                    ? eventTitle(row.eventTypeId)
                    : TARGET_TYPE_LABELS[row.targetType]}
                </td>
                <td>{row.submissions}</td>
                <td>{row.targetType === 'EVENT_TYPE' ? row.bookings : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Button asChild variant="outline" size="sm">
        <a href={routingCsvUrl(form.id)} download>
          <Download className="h-4 w-4" aria-hidden="true" />
          Export CSV
        </a>
      </Button>
    </div>
  );
}
