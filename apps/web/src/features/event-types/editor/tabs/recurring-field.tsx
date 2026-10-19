import { Controller } from 'react-hook-form';

import { RECURRENCE_FREQS, RECURRING_LIMITS } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

import { FREQUENCY_LABELS } from '../../../booking/lib/series.ts';
import { describedBy } from '../fields/described-by.ts';
import { FieldMessage } from '../fields/field-message.tsx';
import { NumberInput } from '../fields/number-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

/**
 * Phase 13 M5: invitees may book the same time weekly or every two weeks, up to a number of
 * meetings; every date is checked and the series is booked all at once. Not for group events
 * or events that need approval (the schema says why).
 */
export function RecurringField({ form }: { form: SettingsForm }) {
  const message = (path: string) => settingsMessage(form, path);
  const isGroup = form.watch('seats') !== null;
  return (
    <Controller
      control={form.control}
      name="recurring"
      render={({ field }) => (
        <div id="field-recurring" className="space-y-3" hidden={isGroup && !field.value.enabled}>
          <div className="flex items-center gap-3">
            <Switch
              id="field-recurring-enabled"
              checked={field.value.enabled}
              aria-describedby={describedBy('field-recurring', message('recurring'))}
              onCheckedChange={(enabled) => {
                field.onChange({ ...field.value, enabled });
              }}
            />
            <Label htmlFor="field-recurring-enabled">Let invitees book a recurring series</Label>
          </div>
          <FieldMessage id="field-recurring" error={message('recurring')} />
          {field.value.enabled && (
            <>
              <fieldset
                id="field-recurring-allowedFreqs"
                className="space-y-2"
                aria-describedby={describedBy(
                  'field-recurring-allowedFreqs',
                  message('recurring.allowedFreqs'),
                )}
              >
                <legend className="text-sm font-medium">How often</legend>
                {RECURRENCE_FREQS.map((freq) => (
                  <label key={freq} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={field.value.allowedFreqs.includes(freq)}
                      onChange={(event) => {
                        const others = field.value.allowedFreqs.filter((value) => value !== freq);
                        field.onChange({
                          ...field.value,
                          allowedFreqs: event.target.checked ? [...others, freq] : others,
                        });
                      }}
                    />
                    {FREQUENCY_LABELS[freq]}
                  </label>
                ))}
                <FieldMessage
                  id="field-recurring-allowedFreqs"
                  error={message('recurring.allowedFreqs')}
                />
              </fieldset>
              <NumberInput
                id="field-recurring-maxCount"
                label="Most meetings in one series"
                hint="Each date is checked like a single booking; if one is not free, nothing is booked (2–24)."
                min={RECURRING_LIMITS.minCount}
                max={RECURRING_LIMITS.maxCount}
                value={field.value.maxCount}
                error={message('recurring.maxCount')}
                onChange={(maxCount) => {
                  field.onChange({ ...field.value, maxCount });
                }}
              />
            </>
          )}
        </div>
      )}
    />
  );
}
