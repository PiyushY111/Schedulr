import { Plus, X } from 'lucide-react';
import * as React from 'react';

import { DURATION_MAX, DURATION_MIN } from '@scheduler/shared';
import { Button, Input, Label } from '@scheduler/ui';

import { FieldMessage } from './field-message.tsx';

interface DurationChipsProps {
  durations: number[];
  defaultDuration: number;
  onChange: (value: { durations: number[]; defaultDuration: number }) => void;
  error?: string | undefined;
  defaultError?: string | undefined;
}

const STEP = 5;

/** Selected durations as chips; one of them is the default (radio). */
export function DurationChips({
  durations,
  defaultDuration,
  onChange,
  error,
  defaultError,
}: DurationChipsProps) {
  const [custom, setCustom] = React.useState('');
  const customMinutes = Number(custom);
  const canAdd =
    Number.isInteger(customMinutes) &&
    customMinutes >= DURATION_MIN &&
    customMinutes <= DURATION_MAX &&
    customMinutes % STEP === 0 &&
    !durations.includes(customMinutes);

  const remove = (minutes: number) => {
    const next = durations.filter((value) => value !== minutes);
    const nextDefault =
      minutes !== defaultDuration
        ? defaultDuration
        : (next.find((value) => value > minutes) ?? next.at(-1) ?? defaultDuration);
    onChange({ durations: next, defaultDuration: nextDefault });
  };

  const add = () => {
    onChange({ durations: [...durations, customMinutes].sort((a, b) => a - b), defaultDuration });
    setCustom('');
  };

  return (
    <fieldset
      className="space-y-3"
      aria-describedby={
        [error && 'durations-error', defaultError && 'default-duration-error']
          .filter(Boolean)
          .join(' ') || undefined
      }
    >
      <legend className="text-sm font-medium">Durations</legend>
      <ul className="flex flex-wrap gap-2">
        {durations.map((minutes) => (
          <li
            key={minutes}
            className="flex items-center gap-2 rounded-full border px-3 py-1 text-sm"
          >
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="default-duration"
                aria-label={`Default: ${String(minutes)} min`}
                checked={minutes === defaultDuration}
                onChange={() => {
                  onChange({ durations, defaultDuration: minutes });
                }}
              />
              <span aria-hidden="true">{minutes} min</span>
            </label>
            <button
              type="button"
              aria-label={`Remove ${String(minutes)} min`}
              className="rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                remove(minutes);
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <FieldMessage id="durations" error={error} />
      <FieldMessage id="default-duration" error={defaultError} />
      <div className="flex items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="field-durations">Custom duration (minutes)</Label>
          <Input
            id="field-durations"
            type="number"
            min={DURATION_MIN}
            max={DURATION_MAX}
            step={STEP}
            className="w-28"
            value={custom}
            onChange={(event) => {
              setCustom(event.target.value);
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!canAdd}
          onClick={add}
          aria-label="Add duration"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add
        </Button>
      </div>
    </fieldset>
  );
}
