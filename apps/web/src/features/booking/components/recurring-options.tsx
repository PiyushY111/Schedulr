import { useQuery } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import * as React from 'react';

import { RECURRING_LIMITS } from '@scheduler/shared';
import type {
  PublicEventPage,
  RecurrenceFrequency,
  RecurrenceRequest,
  SeriesPreviewOccurrence,
  SeriesRefusal,
} from '@scheduler/shared';
import { Label } from '@scheduler/ui';

import type { IanaZone } from '../../../lib/time.ts';
import { seriesPreviewQuery } from '../api/series.ts';
import { FREQUENCY_LABELS } from '../lib/series.ts';
import { describeWhen } from '../lib/when.ts';

const selectClass =
  'native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const REFUSAL_LABELS: Record<SeriesRefusal, string> = {
  taken: 'Not free',
  held: 'Reserved',
  limit: 'Fully booked',
  unavailable: 'Not available',
  rule: 'Not available',
};

interface SeriesDateListProps {
  dates: { startUtc: string; endUtc: string; note?: string | undefined; ok?: boolean }[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  label: string;
}

/** A series' dates in the invitee's zone (preview, confirmation), each with an optional note. */
export function SeriesDateList({ dates, zone, hour12, locale, label }: SeriesDateListProps) {
  return (
    <ol aria-label={label} className="space-y-1 text-sm">
      {dates.map((date) => {
        const when = describeWhen(date.startUtc, date.endUtc, zone, hour12, locale);
        return (
          <li key={date.startUtc} className="flex items-start gap-2">
            {date.ok === undefined ? null : date.ok ? (
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            ) : (
              <X className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
            )}
            <span>
              {when.day}, {when.time}
              {date.note === undefined ? null : (
                <span className="ml-1 text-muted-foreground">— {date.note}</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const noteOf = (occurrence: SeriesPreviewOccurrence) => {
  if (!occurrence.available) return REFUSAL_LABELS[occurrence.reason ?? 'unavailable'];
  return occurrence.shifted ? 'Moved by the clock change' : undefined;
};

interface RecurringOptionsProps {
  page: PublicEventPage;
  startUtc: string;
  duration: number;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  value: RecurrenceRequest | null;
  onChange: (value: RecurrenceRequest | null) => void;
  /** The preview's verdict: every date free (null while it loads or without a series). */
  onBookable?: (bookable: boolean | null) => void;
}

/**
 * Phase 13 M5: "Repeat weekly / every 2 weeks × N", with a preview of each date and whether it
 * is free. Booking checks every date again and books all of them or none.
 */
export function RecurringOptions({
  page,
  startUtc,
  duration,
  zone,
  hour12,
  locale,
  value,
  onChange,
  onBookable,
}: RecurringOptionsProps) {
  const { host, event } = page;
  const { allowedFreqs, maxCount } = event.recurring;
  const counts = Array.from(
    { length: maxCount - RECURRING_LIMITS.minCount + 1 },
    (_, index) => index + RECURRING_LIMITS.minCount,
  );
  const preview = useQuery({
    ...seriesPreviewQuery(host.username, event.slug, {
      startUtc,
      durationMin: duration,
      timeZone: zone,
      recurrence: value ?? { freq: 'WEEKLY', count: RECURRING_LIMITS.minCount },
    }),
    enabled: value !== null,
  });
  const bookable = value === null || preview.data === undefined ? null : preview.data.bookable;
  React.useEffect(() => {
    onBookable?.(bookable);
  }, [bookable, onBookable]);

  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">Repeat</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="recurrence-freq">How often</Label>
          <select
            id="recurrence-freq"
            className={selectClass}
            value={value?.freq ?? 'NONE'}
            onChange={(change) => {
              const freq = change.target.value;
              onChange(
                freq === 'NONE'
                  ? null
                  : {
                      freq: freq as RecurrenceFrequency,
                      count: value?.count ?? Math.min(4, maxCount),
                    },
              );
            }}
          >
            <option value="NONE">Does not repeat</option>
            {allowedFreqs.map((freq) => (
              <option key={freq} value={freq}>
                {FREQUENCY_LABELS[freq]}
              </option>
            ))}
          </select>
        </div>
        {value !== null && (
          <div className="space-y-1.5">
            <Label htmlFor="recurrence-count">Number of meetings</Label>
            <select
              id="recurrence-count"
              className={selectClass}
              value={value.count}
              onChange={(change) => {
                onChange({ ...value, count: Number(change.target.value) });
              }}
            >
              {counts.map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {value !== null && (
        <div aria-live="polite" className="space-y-2">
          {preview.isPending && (
            <p className="text-sm text-muted-foreground">Checking the dates…</p>
          )}
          {preview.isError && (
            <p className="text-sm text-destructive">The dates could not be checked. Try again.</p>
          )}
          {preview.data !== undefined && (
            <>
              <SeriesDateList
                label="Dates in this series"
                zone={zone}
                hour12={hour12}
                locale={locale}
                dates={preview.data.occurrences.map((occurrence) => ({
                  startUtc: occurrence.startUtc,
                  endUtc: occurrence.endUtc,
                  ok: occurrence.available,
                  note: noteOf(occurrence),
                }))}
              />
              {!preview.data.bookable && (
                <p className="text-sm text-destructive">
                  Some dates are not free. Choose fewer meetings or another time: a series is booked
                  all at once.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
