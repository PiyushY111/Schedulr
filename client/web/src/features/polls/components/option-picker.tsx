import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { POLL_MAX_OPTIONS, POLL_MIN_OPTIONS } from '@scheduler/shared';
import { Alert, Button, cn, Skeleton } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import {
  addDays,
  formatSlotTime,
  fromIsoUtc,
  localDateOf,
  parseLocalDate,
} from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { browserLocale, dayHeading } from '../../booking/lib/format.ts';
import { pollSlotsQuery } from '../api/polls.ts';

const DAYS_SHOWN = 7;

interface OptionPickerProps {
  /** Chosen starts (ISO instants), in the order picked. */
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  zone: IanaZone;
  hour12: boolean;
  durationMin: number;
  /** The first day shown (the picker can page forward from here, never before it). */
  firstDay: string;
  /** Starts before this (deadline + 1 h) cannot be offered. */
  earliestStart: number;
  /** Starts the API refused: marked until changed. */
  unavailable: ReadonlySet<string>;
  error: string | undefined;
  /** Which seven days are shown (owned by the builder so it survives step changes). */
  weekStart: string;
  onWeekChange: (day: string) => void;
}

/**
 * The owner's free times for the poll's duration, seven days at a time: click to offer a time
 * (3–10). Busy time, bookings, holds and owner rules are already left out; the API checks again
 * when the poll is created.
 */
export function OptionPicker({
  selected,
  onChange,
  zone,
  hour12,
  durationMin,
  firstDay,
  earliestStart,
  unavailable,
  error,
  weekStart,
  onWeekChange,
}: OptionPickerProps) {
  const locale = browserLocale();
  const to = addDays(parseLocalDate(weekStart), DAYS_SHOWN - 1);
  const slots = useQuery(pollSlotsQuery({ from: weekStart, to, tz: zone, duration: durationMin }));
  const chosen = new Set(selected);
  const full = selected.length >= POLL_MAX_OPTIONS;
  const time = (iso: string) => formatSlotTime(iso, zone, hour12, locale);
  const describe = (iso: string) =>
    `${dayHeading(localDateOf(fromIsoUtc(iso), zone), locale)}, ${time(iso)}`;

  const toggle = (iso: string) => {
    onChange(chosen.has(iso) ? selected.filter((item) => item !== iso) : [...selected, iso]);
  };

  const days = slots.data?.days ?? [];

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">Times to offer</p>
        <p className="text-xs text-muted-foreground">
          {`Your free ${String(durationMin)}-minute times in ${zone}. Pick ${String(POLL_MIN_OPTIONS)}–${String(POLL_MAX_OPTIONS)}, at least an hour after voting closes.`}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Previous 7 days"
          disabled={weekStart <= firstDay}
          onClick={() => {
            const previous = addDays(parseLocalDate(weekStart), -DAYS_SHOWN);
            onWeekChange(previous < firstDay ? firstDay : previous);
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <p className="text-sm font-medium" aria-live="polite">
          {`${dayHeading(weekStart, locale)} – ${dayHeading(to, locale)}`}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Next 7 days"
          onClick={() => {
            onWeekChange(addDays(parseLocalDate(weekStart), DAYS_SHOWN));
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>

      {slots.isPending && <Skeleton className="h-40 w-full" />}
      {slots.isError && <Alert variant="destructive">{formErrorMessage(slots.error)}</Alert>}
      {slots.isSuccess && days.length === 0 && (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No free times these days. Try the next 7 days.
        </p>
      )}
      {days.length > 0 && (
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {days.map((day) => (
            <section
              key={day.date}
              aria-label={dayHeading(day.date, locale)}
              className="space-y-1.5"
            >
              <h3 className="text-xs font-semibold text-muted-foreground">
                {dayHeading(day.date, locale)}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {day.slots.map((slot) => {
                  const on = chosen.has(slot.start);
                  const tooEarly = fromIsoUtc(slot.start) < earliestStart;
                  return (
                    <Button
                      key={slot.start}
                      type="button"
                      size="sm"
                      variant={on ? 'default' : 'outline'}
                      aria-pressed={on}
                      aria-label={`${on ? 'Remove' : 'Offer'} ${describe(slot.start)}`}
                      disabled={tooEarly || (full && !on)}
                      onClick={() => {
                        toggle(slot.start);
                      }}
                    >
                      {time(slot.start)}
                    </Button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        <p className="text-sm font-medium" aria-live="polite">
          {`Selected: ${String(selected.length)} of ${String(POLL_MAX_OPTIONS)}`}
        </p>
        {selected.length > 0 && (
          <ul aria-label="Selected times" className="flex flex-wrap gap-1.5">
            {[...selected].sort().map((iso) => (
              <li
                key={iso}
                className={cn(
                  'flex items-center gap-1 rounded-full border py-0.5 pl-3 pr-1 text-sm',
                  unavailable.has(iso) && 'border-destructive text-destructive',
                )}
              >
                {describe(iso)}
                {unavailable.has(iso) && <span className="sr-only">(not free right now)</span>}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  aria-label={`Remove ${describe(iso)}`}
                  onClick={() => {
                    toggle(iso);
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {unavailable.size > 0 && (
          <p className="text-sm text-destructive">
            Times marked in red are not free any more: remove them and pick others.
          </p>
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
