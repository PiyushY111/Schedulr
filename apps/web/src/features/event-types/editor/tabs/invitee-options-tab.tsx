import { Controller } from 'react-hook-form';

import { Label, Switch } from '@scheduler/ui';

import { TextField } from '../../../../components/form-field.tsx';
import { ZoneField } from '../../../../components/zone-field.tsx';
import { describedBy } from '../fields/described-by.ts';
import { FieldMessage } from '../fields/field-message.tsx';
import { NumberInput } from '../fields/number-input.tsx';

import { ApprovalField } from './approval-field.tsx';
import { RecurringField } from './recurring-field.tsx';
import { SeatsField } from './seats-field.tsx';
import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';
import { WaitlistField } from './waitlist-field.tsx';

/** Loaded data can be invalid (FIXED without a zone): show an empty box then. */
const zoneText = (zone: unknown) => (typeof zone === 'string' ? zone : '');

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function InviteeOptionsTab({ form }: { form: SettingsForm }) {
  const { control, register } = form;
  const message = (path: string) => settingsMessage(form, path);
  const isGroup = form.watch('seats') !== null;
  return (
    <div className="space-y-6">
      <SeatsField form={form} />
      <ApprovalField form={form} />
      <RecurringField form={form} />
      <WaitlistField form={form} />
      <Controller
        control={control}
        name="guests"
        render={({ field }) => (
          <div className="space-y-3" hidden={isGroup}>
            <div className="flex items-center gap-3">
              <Switch
                id="field-guests"
                checked={field.value.allow}
                onCheckedChange={(allow) => {
                  field.onChange(allow ? { allow: true, max: 1 } : { allow: false });
                }}
              />
              <Label htmlFor="field-guests">Let invitees add guests</Label>
            </div>
            {field.value.allow && (
              <NumberInput
                id="field-guests-max"
                label="Max guests"
                min={1}
                max={10}
                value={field.value.max}
                error={message('guests.max')}
                onChange={(max) => {
                  field.onChange({ allow: true, max });
                }}
              />
            )}
          </div>
        )}
      />
      <TextField
        id="field-redirectUrl"
        label="Redirect URL"
        type="url"
        placeholder="https://"
        hint="After booking, send people here. Must start with https://"
        error={message('redirectUrl')}
        {...register('redirectUrl', {
          setValueAs: (value: string | null) => (value === '' || value === null ? null : value),
        })}
      />
      <Controller
        control={control}
        name="timeZone"
        render={({ field }) => (
          <fieldset
            id="field-timeZone"
            className="space-y-3"
            aria-describedby={describedBy('field-timeZone', message('timeZone'))}
          >
            <legend className="text-sm font-medium">Times are shown in</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="time-zone-mode"
                checked={field.value.mode === 'INVITEE'}
                onChange={() => {
                  field.onChange({ mode: 'INVITEE' });
                }}
              />
              The invitee&apos;s time zone
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="time-zone-mode"
                checked={field.value.mode === 'FIXED'}
                onChange={() => {
                  field.onChange({ mode: 'FIXED', zone: browserZone() });
                }}
              />
              One zone for everyone
            </label>
            <FieldMessage id="field-timeZone" error={message('timeZone')} />
            {field.value.mode === 'FIXED' && (
              <ZoneField
                id="field-timeZone-zone"
                label="Fixed time zone"
                value={zoneText(field.value.zone)}
                error={message('timeZone.zone')}
                onChange={(event) => {
                  field.onChange({ mode: 'FIXED', zone: event.target.value });
                }}
              />
            )}
          </fieldset>
        )}
      />
    </div>
  );
}
