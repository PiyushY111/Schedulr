import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { SNIPPET_MAX_SLOTS, SNIPPET_MIN_SLOTS } from '@scheduler/shared';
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
import { snippetSlotsQuery } from '../api/snippets.ts';

const DAYS_SHOWN = 7;

interface SnippetSlotPickerProps {
  eventTypeId: string;
  durationMin: number;
  zone: IanaZone;
  /** Chosen starts (ISO instants). */
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  /** Today in `zone`: the picker never pages before it. */
  firstDay: string;
  weekStart: string;
  onWeekChange: (day: string) => void;
  /** Starts the API refused: marked until removed. */
  unavailable: ReadonlySet<string>;
}

/**
 * The event's free times, seven days at a time: pick 3–5 to put in the email. Busy time, other
 * bookings and holds are already left out; the API checks again on Create.
 */
export function SnippetSlotPicker({
  eventTypeId,
  durationMin,
  zone,
  selected,
  onChange,
  firstDay,
  weekStart,
  onWeekChange,
  unavailable,
}: SnippetSlotPickerProps) {
  const locale = browserLocale();
  const to = addDays(parseLocalDate(weekStart), DAYS_SHOWN - 1);
  const slots = useQuery(
    snippetSlotsQuery({ eventTypeId, from: weekStart, to, tz: zone, duration: durationMin }),
  );
  const chosen = new Set(selected);
  const full = selected.length >= SNIPPET_MAX_SLOTS;
  const time = (iso: string) => formatSlotTime(iso, zone, false, locale);
  const describe = (iso: string) =>
    `${dayHeading(localDateOf(fromIsoUtc(iso), zone), locale)}, ${time(iso)}`;
  const toggle = (iso: string) => {
    onChange(chosen.has(iso) ? selected.filter((item) => item !== iso) : [...selected, iso]);
  };
  const days = slots.data?.days ?? [];

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Times to offer</legend>
      <p className="text-xs text-muted-foreground">
        {`Pick ${String(SNIPPET_MIN_SLOTS)}–${String(SNIPPET_MAX_SLOTS)} of your free ${String(durationMin)}-minute times.`}
      </p>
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

      {slots.isPending && <Skeleton className="h-32 w-full" />}
      {slots.isError && <Alert variant="destructive">{formErrorMessage(slots.error)}</Alert>}
      {slots.isSuccess && days.length === 0 && (
        <p className="py-3 text-center text-sm text-muted-foreground">
          No free times these days. Try the next 7 days.
        </p>
      )}
      {days.length > 0 && (
        <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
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
                  return (
                    <Button
                      key={slot.start}
                      type="button"
                      size="sm"
                      variant={on ? 'default' : 'outline'}
                      aria-pressed={on}
                      aria-label={`${on ? 'Remove' : 'Offer'} ${describe(slot.start)}`}
                      disabled={full && !on}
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

      <p className="text-sm" aria-live="polite">
        {`Selected: ${String(selected.length)} of ${String(SNIPPET_MAX_SLOTS)}`}
      </p>
      {selected.length > 0 && (
        <ul aria-label="Selected times" className="flex flex-wrap gap-1.5">
          {[...selected].sort().map((iso) => (
            <li
              key={iso}
              className={cn(
                'rounded-full border px-3 py-0.5 text-sm',
                unavailable.has(iso) && 'border-destructive text-destructive',
              )}
            >
              {describe(iso)}
              {unavailable.has(iso) && <span className="sr-only"> (not free any more)</span>}
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
