import { Controller } from 'react-hook-form';

import { WAITLIST_LIMITS } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

import { NumberInput } from '../fields/number-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

/**
 * Phase 13 M6: invitees may wait for a full time (or a fully booked day). A freed time is
 * offered to the first one waiting for 30 minutes, then the next. One-host and group events.
 */
export function WaitlistField({ form }: { form: SettingsForm }) {
  const message = (path: string) => settingsMessage(form, path);
  return (
    <Controller
      control={form.control}
      name="waitlist"
      render={({ field }) => (
        <div id="field-waitlist" className="space-y-3">
          <div className="flex items-center gap-3">
            <Switch
              id="field-waitlist-enabled"
              checked={field.value.enabled}
              onCheckedChange={(enabled) => {
                field.onChange({ ...field.value, enabled });
              }}
            />
            <Label htmlFor="field-waitlist-enabled">
              Let invitees join a waitlist for full times
            </Label>
          </div>
          {field.value.enabled && (
            <NumberInput
              id="field-waitlist-maxEntries"
              label="People waiting per time"
              hint="When a time frees up, the first one waiting has 30 minutes to claim it (1–100)."
              min={WAITLIST_LIMITS.minEntries}
              max={WAITLIST_LIMITS.maxEntries}
              value={field.value.maxEntries}
              error={message('waitlist.maxEntries')}
              onChange={(maxEntries) => {
                field.onChange({ ...field.value, maxEntries });
              }}
            />
          )}
        </div>
      )}
    />
  );
}
