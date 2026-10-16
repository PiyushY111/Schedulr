import { NativeSelect } from '@scheduler/ui';

import { timeLabel, timeOptions } from '../lib/rules-form.ts';
import type { TimeFormat } from '../lib/rules-form.ts';

interface TimeSelectProps {
  label: string;
  value: number;
  format: TimeFormat;
  onChange: (minute: number) => void;
  invalid?: boolean;
  describedBy?: string | undefined;
  id?: string;
}

/** A time of day in 15-minute steps (plus the stored value if it is off the grid). */
export function TimeSelect({
  label,
  value,
  format,
  onChange,
  invalid,
  describedBy,
  id,
}: TimeSelectProps) {
  const options = timeOptions(format);
  const withValue = options.some((option) => option.value === value)
    ? options
    : [...options, { value, label: timeLabel(value, format) }].sort((a, b) => a.value - b.value);
  return (
    <NativeSelect
      id={id}
      aria-label={label}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      className="w-[7.25rem] sm:w-32"
      value={String(value)}
      onChange={(event) => {
        onChange(Number(event.target.value));
      }}
    >
      {withValue.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}
