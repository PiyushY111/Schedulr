import type * as React from 'react';

interface NullableFieldProps<T> {
  id: string;
  /** "Limit bookings per day" */
  checkboxLabel: string;
  value: T | null;
  /** The value to start from when the box gets ticked. */
  whenEnabled: T;
  onChange: (value: T | null) => void;
  children: (value: T) => React.ReactNode;
}

/** An optional setting: unticked means `null` (no limit), ticked shows the input. */
export function NullableField<T>({
  id,
  checkboxLabel,
  value,
  whenEnabled,
  onChange,
  children,
}: NullableFieldProps<T>) {
  return (
    <div className="space-y-2 rounded-md border p-3">
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
        <input
          id={id}
          type="checkbox"
          className="h-4 w-4"
          checked={value !== null}
          onChange={(event) => {
            onChange(event.target.checked ? whenEnabled : null);
          }}
        />
        {checkboxLabel}
      </label>
      {value !== null && <div className="pl-6">{children(value)}</div>}
    </div>
  );
}
