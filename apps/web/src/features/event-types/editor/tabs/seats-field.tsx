import { Controller } from 'react-hook-form';

import { SEAT_LIMITS } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

import { describedBy } from '../fields/described-by.ts';
import { FieldMessage } from '../fields/field-message.tsx';
import { NumberInput } from '../fields/number-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

/** A new group starts with room for this many people. */
const DEFAULT_GROUP_SIZE = 10;

/**
 * Phase 12: one-on-one or a group session with a seat limit. A group has no guests (each person
 * books their own seat), so choosing it switches guests off.
 */
export function SeatsField({ form }: { form: SettingsForm }) {
  const message = (path: string) => settingsMessage(form, path);
  return (
    <Controller
      control={form.control}
      name="seats"
      render={({ field }) => (
        <fieldset
          id="field-seats"
          className="space-y-3"
          aria-describedby={describedBy('field-seats', message('seats'))}
        >
          <legend className="text-sm font-medium">Who books each time</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="event-kind"
              checked={field.value === null}
              onChange={() => {
                field.onChange(null);
              }}
            />
            One person (one-on-one)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="event-kind"
              checked={field.value !== null}
              onChange={() => {
                field.onChange({ limit: DEFAULT_GROUP_SIZE, showAttendees: false });
                form.setValue('guests', { allow: false }, { shouldDirty: true });
              }}
            />
            A group: several people join the same time
          </label>
          <FieldMessage id="field-seats" error={message('seats')} />
          {field.value !== null && (
            <div className="space-y-3 border-l-2 border-border pl-4">
              <NumberInput
                id="field-seats-limit"
                label="Seats per time"
                min={SEAT_LIMITS.min}
                max={SEAT_LIMITS.max}
                value={field.value.limit}
                error={message('seats.limit')}
                onChange={(limit) => {
                  field.onChange({ ...field.value, limit });
                }}
              />
              <div className="flex items-center gap-3">
                <Switch
                  id="field-seats-show"
                  checked={field.value.showAttendees}
                  onCheckedChange={(showAttendees) => {
                    field.onChange({ ...field.value, showAttendees });
                  }}
                />
                <Label htmlFor="field-seats-show">
                  Show invitees who else joined (first names only)
                </Label>
              </div>
            </div>
          )}
        </fieldset>
      )}
    />
  );
}
