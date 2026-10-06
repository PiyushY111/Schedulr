import { useMemo } from 'react';

import { useDebouncedValue } from '../../../lib/use-debounced-value.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { useRulePreview } from '../api/rules.ts';
import type { GlobalRule } from '../schemas/index.ts';

const DEBOUNCE_MS = 400;
const DAYS_SHOWN = 5;

const slots = (count: number) => `${String(count)} slot${count === 1 ? '' : 's'}`;

/**
 * "This removes N slots in the next 14 days", for the form's current (valid) values. Asks the
 * server once typing pauses; `rule` undefined (invalid input) shows nothing.
 */
export function RulePreview({ rule, locale }: { rule: GlobalRule | undefined; locale: string }) {
  // The form hands a new object each render: key the debounce by content.
  const json = rule === undefined ? undefined : JSON.stringify(rule);
  const settled = useDebouncedValue(json, DEBOUNCE_MS);
  const asked = useMemo(
    () => (settled === undefined ? undefined : (JSON.parse(settled) as GlobalRule)),
    [settled],
  );
  const preview = useRulePreview(asked);

  if (asked === undefined) return null;
  return (
    <div aria-live="polite" className="rounded-md bg-muted/50 p-3 text-sm">
      {preview.isPending ? (
        <p className="text-muted-foreground">Checking the effect on your booking page…</p>
      ) : preview.isError ? (
        <p className="text-destructive">Could not preview this rule right now.</p>
      ) : preview.data.eventTypeId === null ? (
        <p className="text-muted-foreground">Create an event type to see this rule’s effect.</p>
      ) : preview.data.removed === 0 ? (
        <p>No open slots are removed in the next 14 days.</p>
      ) : (
        <>
          <p className="font-medium">
            This removes {slots(preview.data.removed)} in the next 14 days.
          </p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {preview.data.days.slice(0, DAYS_SHOWN).map((day) => (
              <li key={day.date}>
                {longDate(day.date, locale)}: {slots(day.removed)}
              </li>
            ))}
            {preview.data.days.length > DAYS_SHOWN && (
              <li>and {String(preview.data.days.length - DAYS_SHOWN)} more days</li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
