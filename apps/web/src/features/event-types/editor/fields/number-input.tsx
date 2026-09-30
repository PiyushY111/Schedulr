import type * as React from 'react';

import { Input, Label } from '@scheduler/ui';

import { describedBy } from './described-by.ts';
import { FieldMessage } from './field-message.tsx';

export interface NumberInputProps {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  error?: string | undefined;
  hint?: string | undefined;
  min?: number;
  max?: number;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** A whole-number input; an empty box is NaN, which the schema reports. */
export function NumberInput({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  min,
  max,
  inputRef,
}: NumberInputProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        ref={inputRef}
        type="number"
        inputMode="numeric"
        className="w-28"
        min={min}
        max={max}
        value={Number.isNaN(value) ? '' : value}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        onChange={(event) => {
          onChange(event.target.value === '' ? Number.NaN : Number(event.target.value));
        }}
      />
      <FieldMessage id={id} error={error} hint={hint} />
    </div>
  );
}
