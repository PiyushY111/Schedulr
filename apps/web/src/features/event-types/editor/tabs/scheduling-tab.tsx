import { Controller } from 'react-hook-form';

import { SLOT_STEPS } from '@scheduler/shared';
import { Label, NativeSelect } from '@scheduler/ui';

import type { ScheduleSummary } from '../../../availability/api/schedules.ts';
import { describedBy } from '../fields/described-by.ts';
import { FieldMessage } from '../fields/field-message.tsx';
import { UnitInput } from '../fields/unit-input.tsx';
import { WindowField } from '../fields/window-field.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

export function SchedulingTab({
  form,
  schedules,
}: {
  form: SettingsForm;
  schedules: ScheduleSummary[];
}) {
  const { control } = form;
  const message = (path: string) => settingsMessage(form, path);
  const fallback = schedules.find((schedule) => schedule.isDefault);
  const scheduleError = message('scheduleId');
  const slotStepError = message('slotStepMin');
  return (
    <div className="space-y-6">
      <Controller
        control={control}
        name="scheduleId"
        render={({ field }) => (
          <div className="space-y-1.5">
            <Label htmlFor="field-scheduleId">Schedule</Label>
            <NativeSelect
              id="field-scheduleId"
              className="max-w-sm"
              value={field.value ?? ''}
              aria-invalid={scheduleError ? true : undefined}
              aria-describedby={describedBy('field-scheduleId', scheduleError)}
              onChange={(event) => {
                field.onChange(event.target.value === '' ? null : event.target.value);
              }}
            >
              <option value="">Use default schedule{fallback ? ` (${fallback.name})` : ''}</option>
              {schedules.map((schedule) => (
                <option key={schedule.id} value={schedule.id}>
                  {schedule.name}
                  {schedule.isDefault ? ' (default)' : ''}
                </option>
              ))}
            </NativeSelect>
            <FieldMessage id="field-scheduleId" error={scheduleError} />
          </div>
        )}
      />
      <Controller
        control={control}
        name="window"
        render={({ field }) => (
          <WindowField
            value={field.value}
            onChange={field.onChange}
            errors={{
              type: message('window.type') ?? message('window'),
              days: message('window.days'),
              start: message('window.start'),
              end: message('window.end'),
            }}
          />
        )}
      />
      <Controller
        control={control}
        name="minNoticeMin"
        render={({ field }) => (
          <UnitInput
            id="field-minNoticeMin"
            label="Minimum notice"
            hint="How soon before a meeting people can still book it."
            value={field.value}
            onChange={field.onChange}
            error={message('minNoticeMin')}
          />
        )}
      />
      <Controller
        control={control}
        name="slotStepMin"
        render={({ field }) => (
          <div className="space-y-1.5">
            <Label htmlFor="field-slotStepMin">Start times every</Label>
            <NativeSelect
              id="field-slotStepMin"
              className="max-w-xs"
              value={field.value === null ? '' : String(field.value)}
              aria-invalid={slotStepError ? true : undefined}
              aria-describedby={describedBy('field-slotStepMin', slotStepError)}
              onChange={(event) => {
                field.onChange(event.target.value === '' ? null : Number(event.target.value));
              }}
            >
              <option value="">Length of the meeting</option>
              {SLOT_STEPS.map((step) => (
                <option key={step} value={step}>
                  {step} min
                </option>
              ))}
            </NativeSelect>
            <FieldMessage id="field-slotStepMin" error={slotStepError} />
          </div>
        )}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Controller
          control={control}
          name="bufferBeforeMin"
          render={({ field }) => (
            <UnitInput
              id="field-bufferBeforeMin"
              label="Buffer before"
              value={field.value}
              onChange={field.onChange}
              error={message('bufferBeforeMin')}
            />
          )}
        />
        <Controller
          control={control}
          name="bufferAfterMin"
          render={({ field }) => (
            <UnitInput
              id="field-bufferAfterMin"
              label="Buffer after"
              value={field.value}
              onChange={field.onChange}
              error={message('bufferAfterMin')}
            />
          )}
        />
      </div>
    </div>
  );
}
