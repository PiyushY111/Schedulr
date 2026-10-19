import { Controller } from 'react-hook-form';

import { APPROVAL_EXPIRY_LIMITS } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

import { NumberInput } from '../fields/number-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

/**
 * Phase 12 M2: bookings become requests the owner approves or declines; an unanswered one expires
 * after the chosen hours and frees the time.
 */
export function ApprovalField({ form }: { form: SettingsForm }) {
  const message = (path: string) => settingsMessage(form, path);
  return (
    <Controller
      control={form.control}
      name="approval"
      render={({ field }) => (
        <div id="field-approval" className="space-y-3">
          <div className="flex items-center gap-3">
            <Switch
              id="field-approval-required"
              checked={field.value.required}
              onCheckedChange={(required) => {
                field.onChange({ ...field.value, required });
              }}
            />
            <Label htmlFor="field-approval-required">Requires approval</Label>
          </div>
          {field.value.required && (
            <NumberInput
              id="field-approval-expiryHours"
              label="Hours before an unanswered request expires"
              hint="The time is held for the invitee until you answer or it expires (1–168 hours)."
              min={APPROVAL_EXPIRY_LIMITS.minHours}
              max={APPROVAL_EXPIRY_LIMITS.maxHours}
              value={field.value.expiryHours}
              error={message('approval.expiryHours')}
              onChange={(expiryHours) => {
                field.onChange({ ...field.value, expiryHours });
              }}
            />
          )}
        </div>
      )}
    />
  );
}
