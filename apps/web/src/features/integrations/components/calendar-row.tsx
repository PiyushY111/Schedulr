import { ChevronDown } from 'lucide-react';
import * as React from 'react';

import type { CalendarPatch, CalendarView } from '@scheduler/shared';
import { Switch } from '@scheduler/ui';

interface CalendarRowProps {
  calendar: CalendarView;
  disabled: boolean;
  onChange: (patch: CalendarPatch) => void;
}

const IGNORE_OPTIONS = [
  { key: 'ignoreFree', label: 'Ignore free events' },
  { key: 'ignoreAllDay', label: 'Ignore all-day events' },
  { key: 'ignoreDeclined', label: 'Ignore declined events' },
] as const;

/** One Google calendar: does it block time, and which of its events count. */
export function CalendarRow({ calendar, disabled, onChange }: CalendarRowProps) {
  const [advanced, setAdvanced] = React.useState(false);
  const panelId = `calendar-${calendar.id}-advanced`;
  return (
    <li className="space-y-2 py-3">
      <div className="flex items-center gap-3">
        <span
          className="h-3 w-3 shrink-0 rounded-full"
          style={{ backgroundColor: calendar.color ?? 'var(--muted-foreground)' }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            {calendar.name}
            {calendar.isPrimary && (
              <span className="ml-2 text-xs text-muted-foreground">Primary</span>
            )}
          </p>
          {calendar.syncError !== null && (
            <p className="text-xs text-destructive">
              {calendar.syncError === 'too_many_events'
                ? 'Too many events to import'
                : 'Could not sync this calendar'}
            </p>
          )}
        </div>
        <Switch
          checked={calendar.checkConflicts}
          disabled={disabled}
          aria-label={`Check ${calendar.name} for conflicts`}
          onCheckedChange={(checkConflicts) => {
            onChange({ checkConflicts });
          }}
        />
      </div>
      <button
        type="button"
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={advanced}
        aria-controls={panelId}
        onClick={() => {
          setAdvanced((open) => !open);
        }}
      >
        <ChevronDown
          className={`h-3 w-3 transition-transform ${advanced ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
        Advanced options for {calendar.name}
      </button>
      {advanced && (
        <fieldset id={panelId} className="space-y-1.5 pl-6">
          <legend className="sr-only">Which events of {calendar.name} block time</legend>
          {IGNORE_OPTIONS.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={calendar[key]}
                disabled={disabled}
                onChange={(event) => {
                  onChange({ [key]: event.target.checked });
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
    </li>
  );
}
