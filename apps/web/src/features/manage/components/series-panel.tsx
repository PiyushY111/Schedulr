import { Repeat } from 'lucide-react';
import * as React from 'react';

import type { SeriesOccurrenceView, SeriesView } from '@scheduler/shared';
import { Badge, Button, toast } from '@scheduler/ui';

import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { FREQUENCY_LABELS } from '../../booking/lib/series.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { useCancelSeries } from '../api.ts';

import { CancelDialog } from './cancel-dialog.tsx';

const LIVE = new Set(['CONFIRMED', 'PENDING']);

type Target = { scope: 'one'; occurrence: SeriesOccurrenceView } | { scope: 'future' };

function statusOf(occurrence: SeriesOccurrenceView, current: string) {
  if (occurrence.status === 'CANCELLED') return 'Cancelled';
  if (occurrence.uid === current) return 'This booking';
  if (occurrence.moved) return 'Moved';
  return null;
}

interface SeriesPanelProps {
  token: string;
  series: SeriesView;
  /** The booking this manage link is for. */
  uid: string;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/**
 * Phase 13 M5: the invitee's series from any of its links — every date, cancel one of them, or
 * all the future ones at once (the cancel notice still applies to each).
 */
export function SeriesPanel({ token, series, uid, zone, hour12, locale }: SeriesPanelProps) {
  const cancel = useCancelSeries(token);
  const [target, setTarget] = React.useState<Target | null>(null);
  const upcoming = (occurrence: SeriesOccurrenceView) =>
    LIVE.has(occurrence.status) && fromIsoUtc(occurrence.startUtc) > now();

  return (
    <section aria-labelledby="series-heading" className="space-y-3 rounded-lg border p-4">
      <h2 id="series-heading" className="flex items-center gap-2 text-base font-semibold">
        <Repeat className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {FREQUENCY_LABELS[series.freq]}, {series.count} meetings
      </h2>
      <ol className="space-y-2 text-sm">
        {series.occurrences.map((occurrence) => {
          const when = describeWhen(occurrence.startUtc, occurrence.endUtc, zone, hour12, locale);
          const status = statusOf(occurrence, uid);
          return (
            <li
              key={occurrence.index}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className={occurrence.status === 'CANCELLED' ? 'line-through' : undefined}>
                {when.day}, {when.time}
              </span>
              <span className="flex items-center gap-2">
                {status !== null && <Badge variant="secondary">{status}</Badge>}
                {occurrence.uid !== uid && upcoming(occurrence) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Cancel ${when.day}`}
                    onClick={() => {
                      setTarget({ scope: 'one', occurrence });
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {series.upcoming > 0 && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setTarget({ scope: 'future' });
          }}
        >
          Cancel all future meetings
        </Button>
      )}
      <CancelDialog
        open={target !== null}
        title={
          target?.scope === 'future'
            ? `Cancel ${String(series.upcoming)} future meetings?`
            : 'Cancel this meeting of the series?'
        }
        description={
          target?.scope === 'future'
            ? 'Every meeting that has not started is cancelled. Meetings too close to cancel stay.'
            : 'Only this date is cancelled; the rest of the series stays.'
        }
        confirmLabel={target?.scope === 'future' ? 'Cancel future meetings' : 'Cancel meeting'}
        pending={cancel.isPending}
        error={cancel.error ? formErrorMessage(cancel.error) : undefined}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null);
            cancel.reset();
          }
        }}
        onConfirm={(reason) => {
          if (target === null) return;
          const why = reason === undefined ? {} : { reason };
          cancel.mutate(
            target.scope === 'future'
              ? { scope: 'future', ...why }
              : { scope: 'one', uid: target.occurrence.uid, ...why },
            {
              onSuccess: () => {
                setTarget(null);
                toast.success(
                  target.scope === 'future' ? 'The future meetings are cancelled.' : 'Cancelled.',
                );
              },
            },
          );
        }}
      />
    </section>
  );
}
