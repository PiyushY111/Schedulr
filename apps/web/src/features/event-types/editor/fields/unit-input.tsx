import * as React from 'react';

import { Input, Label, NativeSelect } from '@scheduler/ui';

import { describedBy } from './described-by.ts';
import { FieldMessage } from './field-message.tsx';
import { toUnit, UNITS } from './unit.ts';
import type { Unit } from './unit.ts';

export interface UnitInputProps {
  id: string;
  label: string;
  value: number;
  onChange: (minutes: number) => void;
  error?: string | undefined;
  hint?: string | undefined;
  inputRef?: React.Ref<HTMLInputElement>;
}

/**
 * Minutes shown as number + unit (minutes / hours / days), starting from the largest exact
 * unit. Changing the unit keeps the number and changes the meaning (3 hours → 3 days).
 */
export function UnitInput({ id, label, value, onChange, error, hint, inputRef }: UnitInputProps) {
  const [unit, setUnit] = React.useState<Unit>(() => toUnit(value).unit);
  const [text, setText] = React.useState(() => String(toUnit(value).amount));

  // Follow outside changes (a reset after save), but not our own echo.
  const lastEmitted = React.useRef(value);
  React.useEffect(() => {
    if (value === lastEmitted.current) return;
    const next = toUnit(value);
    lastEmitted.current = value;
    setUnit(next.unit);
    setText(String(next.amount));
  }, [value]);

  const emit = (nextText: string, nextUnit: Unit) => {
    const amount = Number(nextText);
    const minutes =
      nextText.trim() === '' || !Number.isFinite(amount)
        ? Number.NaN
        : Math.round(amount * UNITS[nextUnit]);
    lastEmitted.current = minutes;
    onChange(minutes);
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          ref={inputRef}
          type="number"
          inputMode="numeric"
          className="w-28"
          value={text}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
          onChange={(event) => {
            setText(event.target.value);
            emit(event.target.value, unit);
          }}
        />
        <NativeSelect
          aria-label={`${label} unit`}
          className="w-32"
          value={unit}
          onChange={(event) => {
            const nextUnit = event.target.value as Unit;
            setUnit(nextUnit);
            emit(text, nextUnit);
          }}
        >
          <option value="minutes">minutes</option>
          <option value="hours">hours</option>
          <option value="days">days</option>
        </NativeSelect>
      </div>
      <FieldMessage id={id} error={error} hint={hint} />
    </div>
  );
}
