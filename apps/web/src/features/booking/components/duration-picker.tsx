import * as React from 'react';

import { cn } from '@scheduler/ui';

interface DurationPickerProps {
  durations: readonly number[];
  value: number;
  onChange: (duration: number) => void;
}

/** Native radios (arrow keys for free), drawn as pills. Hidden when there is only one length. */
export function DurationPicker({ durations, value, onChange }: DurationPickerProps) {
  const name = React.useId();
  if (durations.length < 2) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Duration</legend>
      <div className="flex flex-wrap gap-2">
        {durations.map((duration) => (
          <label
            key={duration}
            className={cn(
              'cursor-pointer rounded-full border px-3 py-1 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
              duration === value && 'border-primary bg-primary text-primary-foreground',
            )}
          >
            <input
              type="radio"
              name={name}
              value={duration}
              checked={duration === value}
              className="sr-only"
              onChange={() => {
                onChange(duration);
              }}
            />
            {duration} min
          </label>
        ))}
      </div>
    </fieldset>
  );
}
