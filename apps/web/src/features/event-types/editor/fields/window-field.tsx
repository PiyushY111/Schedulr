import type { EventSettings } from '@scheduler/shared';
import { cn, Input, Label } from '@scheduler/ui';

import { describedBy } from './described-by.ts';
import { FieldMessage } from './field-message.tsx';
import { NumberInput } from './number-input.tsx';

type BookingWindow = EventSettings['window'];

interface WindowFieldProps {
  value: BookingWindow;
  onChange: (value: BookingWindow) => void;
  errors: {
    days?: string | undefined;
    start?: string | undefined;
    end?: string | undefined;
    type?: string | undefined;
  };
}

const CHOICES = [
  { type: 'ROLLING', label: 'Rolling days' },
  { type: 'RANGE', label: 'Date range' },
  { type: 'INDEFINITE', label: 'Indefinitely' },
] as const;

const FRESH: Record<BookingWindow['type'], BookingWindow> = {
  ROLLING: { type: 'ROLLING', days: 60, businessDays: false },
  RANGE: { type: 'RANGE', start: '', end: '' },
  INDEFINITE: { type: 'INDEFINITE' },
};

function DateInput({
  id,
  label,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error?: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        className="w-44"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error)}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <FieldMessage id={id} error={error} />
    </div>
  );
}

/** How far ahead people can book: a segmented choice, then the inputs of that choice. */
export function WindowField({ value, onChange, errors }: WindowFieldProps) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Booking window</legend>
      <div
        id="field-window-type"
        role="radiogroup"
        aria-label="Booking window type"
        aria-invalid={errors.type ? true : undefined}
        aria-describedby={describedBy('field-window-type', errors.type)}
        className="inline-flex flex-wrap rounded-lg bg-muted p-1"
      >
        {CHOICES.map((choice) => (
          <label
            key={choice.type}
            className={cn(
              'cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
              value.type === choice.type ? 'bg-background shadow-xs' : 'text-muted-foreground',
            )}
          >
            <input
              type="radio"
              name="window-type"
              className="sr-only"
              checked={value.type === choice.type}
              onChange={() => {
                onChange(FRESH[choice.type]);
              }}
            />
            {choice.label}
          </label>
        ))}
      </div>
      <FieldMessage id="field-window-type" error={errors.type} />
      {value.type === 'ROLLING' && (
        <div className="flex flex-wrap items-end gap-4">
          <NumberInput
            id="field-window-days"
            label="Days into the future"
            value={value.days}
            error={errors.days}
            onChange={(days) => {
              onChange({ ...value, days });
            }}
          />
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={value.businessDays}
              onChange={(event) => {
                onChange({ ...value, businessDays: event.target.checked });
              }}
            />
            Count business days only
          </label>
        </div>
      )}
      {value.type === 'RANGE' && (
        <div className="flex flex-wrap gap-4">
          <DateInput
            id="field-window-start"
            label="Start date"
            value={value.start}
            error={errors.start}
            onChange={(start) => {
              onChange({ ...value, start });
            }}
          />
          <DateInput
            id="field-window-end"
            label="End date"
            value={value.end}
            error={errors.end}
            onChange={(end) => {
              onChange({ ...value, end });
            }}
          />
        </div>
      )}
      {value.type === 'INDEFINITE' && (
        <p className="text-sm text-muted-foreground">People can book any date in the future.</p>
      )}
    </fieldset>
  );
}
