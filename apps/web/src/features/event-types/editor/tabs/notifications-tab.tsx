import { X } from 'lucide-react';
import * as React from 'react';
import { Controller } from 'react-hook-form';

import { REMINDER_LIMITS } from '@scheduler/shared';
import { Button, Label, Switch } from '@scheduler/ui';

import { FieldMessage } from '../fields/field-message.tsx';
import { UnitInput } from '../fields/unit-input.tsx';
import { formatUnit } from '../fields/unit.ts';

import { EventWordingSection, FollowUpSection } from './follow-up-section.tsx';
import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

/** Quick picks; anything else (5 min … 7 days) through "Custom". */
const PRESETS = [15, 60, 1440] as const;
const longestFirst = (offsets: readonly number[]) => [...offsets].sort((a, b) => b - a);

function OffsetsField({ form }: { form: SettingsForm }) {
  const [custom, setCustom] = React.useState(30);
  return (
    <Controller
      control={form.control}
      name="reminders.offsetsMin"
      render={({ field }) => {
        const offsets = field.value;
        const full = offsets.length >= REMINDER_LIMITS.maxCount;
        const set = (next: number[]) => {
          field.onChange(longestFirst(next));
        };
        const customValid =
          Number.isInteger(custom) &&
          custom >= REMINDER_LIMITS.minOffsetMin &&
          custom <= REMINDER_LIMITS.maxOffsetMin &&
          !offsets.includes(custom);
        const error =
          settingsMessage(form, 'reminders.offsetsMin') ??
          settingsMessage(form, 'reminders.offsetsMin.0');
        return (
          <fieldset className="space-y-3" aria-describedby="field-reminders-offsetsMin-hint">
            <legend className="text-sm font-medium">Send reminders</legend>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick picks">
              {PRESETS.map((minutes) => {
                const on = offsets.includes(minutes);
                return (
                  <Button
                    key={minutes}
                    type="button"
                    size="sm"
                    variant={on ? 'default' : 'outline'}
                    aria-pressed={on}
                    disabled={!on && full}
                    onClick={() => {
                      set(
                        on ? offsets.filter((offset) => offset !== minutes) : [...offsets, minutes],
                      );
                    }}
                  >
                    {formatUnit(minutes)} before
                  </Button>
                );
              })}
            </div>
            {offsets.length === 0 ? (
              <p className="text-sm text-muted-foreground">No reminders are sent.</p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Reminders">
                {longestFirst(offsets).map((minutes) => (
                  <li
                    key={minutes}
                    className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm"
                  >
                    {formatUnit(minutes)} before
                    <button
                      type="button"
                      className="rounded-full p-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Remove the ${formatUnit(minutes)} reminder`}
                      onClick={() => {
                        set(offsets.filter((offset) => offset !== minutes));
                      }}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <UnitInput
                id="field-reminders-custom"
                label="Custom reminder"
                value={custom}
                onChange={setCustom}
              />
              <Button
                type="button"
                variant="outline"
                disabled={full || !customValid}
                onClick={() => {
                  set([...offsets, custom]);
                }}
              >
                Add reminder
              </Button>
            </div>
            <FieldMessage
              id="field-reminders-offsetsMin"
              error={error}
              hint={`Between 5 minutes and 7 days before the meeting, up to ${String(REMINDER_LIMITS.maxCount)}. Changes apply to bookings made after you save.`}
            />
          </fieldset>
        );
      }}
    />
  );
}

function AudienceSwitch({
  form,
  name,
  label,
}: {
  form: SettingsForm;
  name: 'reminders.invitee' | 'reminders.owner';
  label: string;
}) {
  const id = `field-${name.replace('.', '-')}`;
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-3">
          <Switch id={id} checked={field.value} onCheckedChange={field.onChange} />
          <Label htmlFor={id}>{label}</Label>
        </div>
      )}
    />
  );
}

/**
 * Phase 7 M7: reminder emails before the meeting, for the invitee and the host. Phase 10: the
 * follow-up after it, and this event's own email wording.
 */
export function NotificationsTab({
  form,
  eventTypeId,
}: {
  form: SettingsForm;
  eventTypeId: string;
}) {
  return (
    <div className="space-y-6">
      <OffsetsField form={form} />
      <div className="space-y-3">
        <AudienceSwitch form={form} name="reminders.invitee" label="Remind the invitee" />
        <AudienceSwitch form={form} name="reminders.owner" label="Remind me" />
      </div>
      <p className="text-sm text-muted-foreground">
        Every reminder has an unsubscribe link; confirmations and changes are always sent.
      </p>
      <FollowUpSection form={form} />
      <EventWordingSection eventTypeId={eventTypeId} />
    </div>
  );
}
