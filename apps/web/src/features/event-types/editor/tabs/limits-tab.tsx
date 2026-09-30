import { Controller } from 'react-hook-form';

import { NullableField } from '../fields/nullable-field.tsx';
import { NumberInput } from '../fields/number-input.tsx';
import { UnitInput } from '../fields/unit-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

type NumberPath =
  | 'dailyLimit'
  | 'weeklyLimit'
  | 'reschedulePolicy.rescheduleMinNoticeMin'
  | 'reschedulePolicy.cancelMinNoticeMin'
  | 'reschedulePolicy.maxReschedules';

interface Row {
  path: NumberPath;
  checkboxLabel: string;
  label: string;
  whenEnabled: number;
  unit: boolean;
}

const ROWS: Row[] = [
  {
    path: 'dailyLimit',
    checkboxLabel: 'Limit bookings per day',
    label: 'Max per day',
    whenEnabled: 1,
    unit: false,
  },
  {
    path: 'weeklyLimit',
    checkboxLabel: 'Limit bookings per week',
    label: 'Max per week',
    whenEnabled: 5,
    unit: false,
  },
  {
    path: 'reschedulePolicy.rescheduleMinNoticeMin',
    checkboxLabel: 'Require notice to reschedule',
    label: 'Reschedule notice',
    whenEnabled: 1440,
    unit: true,
  },
  {
    path: 'reschedulePolicy.cancelMinNoticeMin',
    checkboxLabel: 'Require notice to cancel',
    label: 'Cancel notice',
    whenEnabled: 1440,
    unit: true,
  },
  {
    path: 'reschedulePolicy.maxReschedules',
    checkboxLabel: 'Limit reschedules',
    label: 'Max reschedules',
    whenEnabled: 1,
    unit: false,
  },
];

/** Optional limits: unticked is `null` (no limit). */
export function LimitsTab({ form }: { form: SettingsForm }) {
  return (
    <div className="space-y-4">
      {ROWS.map((row) => {
        const id = `field-${row.path.replaceAll('.', '-')}`;
        return (
          <Controller
            key={row.path}
            control={form.control}
            name={row.path}
            render={({ field }) => (
              <NullableField
                id={`${id}-enabled`}
                checkboxLabel={row.checkboxLabel}
                value={field.value}
                whenEnabled={row.whenEnabled}
                onChange={field.onChange}
              >
                {(value) =>
                  row.unit ? (
                    <UnitInput
                      id={id}
                      label={row.label}
                      value={value}
                      onChange={field.onChange}
                      error={settingsMessage(form, row.path)}
                    />
                  ) : (
                    <NumberInput
                      id={id}
                      label={row.label}
                      value={value}
                      onChange={field.onChange}
                      error={settingsMessage(form, row.path)}
                    />
                  )
                }
              </NullableField>
            )}
          />
        );
      })}
    </div>
  );
}
