import { X } from 'lucide-react';
import * as React from 'react';
import { useController } from 'react-hook-form';

import { Button, Input, Label } from '@scheduler/ui';

import { fieldDomId } from '../lib/form-model.ts';
import type { BookingFormControl } from '../lib/form-model.ts';

interface GuestEmailsFieldProps {
  control: BookingFormControl;
  maxGuests: number;
}

const SEPARATORS = /[\s,;]+/;

/**
 * Guests as chips: type an address, then Enter, comma or "Add". The input is disabled once the
 * event's limit is reached; the shared schema still checks each address.
 */
export function GuestEmailsField({ control, maxGuests }: GuestEmailsFieldProps) {
  const {
    field: { ref: inputRef, onBlur, onChange, value: guests },
    fieldState,
  } = useController({ control, name: 'form.guests' });
  const [draft, setDraft] = React.useState('');
  const id = fieldDomId('form.guests');
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const full = guests.length >= maxGuests;
  const itemErrors = Array.isArray(fieldState.error)
    ? (fieldState.error as ({ message?: string } | undefined)[])
    : [];
  const error =
    fieldState.error?.message ?? itemErrors.find((item) => item?.message)?.message ?? undefined;

  const add = () => {
    const entries = draft
      .split(SEPARATORS)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');
    if (entries.length === 0) return;
    onChange([...guests, ...entries].slice(0, maxGuests));
    setDraft('');
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Guests</Label>
      {guests.length > 0 && (
        <ul aria-label="Guests added" className="flex flex-wrap gap-2">
          {guests.map((guest, index) => (
            <li
              key={`${guest}-${String(index)}`}
              className={`flex items-center gap-1 rounded-full border py-0.5 pl-3 pr-1 text-sm ${itemErrors[index] ? 'border-destructive' : ''}`}
            >
              {guest}
              <button
                type="button"
                aria-label={`Remove ${guest}`}
                className="rounded-full p-1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  onChange(guests.filter((_, position) => position !== index));
                }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          ref={inputRef}
          type="email"
          value={draft}
          disabled={full}
          placeholder={full ? '' : 'guest@example.com'}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hintId, error ? errorId : undefined].filter(Boolean).join(' ')}
          onBlur={onBlur}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={full || draft.trim() === ''}
          onClick={add}
        >
          Add
        </Button>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        {full
          ? `You can invite up to ${String(maxGuests)} guests.`
          : `Up to ${String(maxGuests)} guests. They get the invitation too.`}
      </p>
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
