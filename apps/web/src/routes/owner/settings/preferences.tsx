import { zodResolver } from '@hookform/resolvers/zod';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { TIME_FORMATS, timeZoneSchema, WEEK_STARTS } from '@scheduler/shared';
import type { Me, PreferencesUpdate } from '@scheduler/shared';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  NativeSelect,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import { useUpdatePreferences } from '../../../features/settings/api.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

const schema = z.object({
  timeZone: timeZoneSchema,
  weekStart: z.enum(WEEK_STARTS),
  timeFormat: z.enum(TIME_FORMATS),
});
type Form = z.infer<typeof schema>;

const DAY_NAMES: Readonly<Record<Form['weekStart'], string>> = {
  MONDAY: 'Monday',
  SUNDAY: 'Sunday',
};

/** "Monday, 09:00" / "Sunday, 9:00 AM": what dates will look like with these choices. */
function preview({ weekStart, timeFormat }: Pick<Form, 'weekStart' | 'timeFormat'>): string {
  const nineAm = new Date(Date.UTC(2026, 0, 5, 9, 0));
  const time = new Intl.DateTimeFormat('en-US', {
    hour: timeFormat === 'H12' ? 'numeric' : '2-digit',
    minute: '2-digit',
    hour12: timeFormat === 'H12',
    timeZone: 'UTC',
  }).format(nineAm);
  return `${DAY_NAMES[weekStart]}, ${time}`;
}

export function PreferencesSettings() {
  const { data: me } = useSuspenseQuery(meQueryOptions);
  if (me === null) return null;
  return <PreferencesForm me={me} />;
}

function PreferencesForm({ me }: { me: Me }) {
  const update = useUpdatePreferences();
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, dirtyFields, isDirty },
  } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { timeZone: me.timeZone, weekStart: me.weekStart, timeFormat: me.timeFormat },
  });

  const onSubmit = handleSubmit((values) => {
    const patch = Object.fromEntries(
      Object.keys(dirtyFields).map((field) => [field, values[field as keyof Form]]),
    ) as PreferencesUpdate;
    update.mutate(patch, {
      onSuccess: ({ me: saved }) => {
        reset({
          timeZone: saved.timeZone,
          weekStart: saved.weekStart,
          timeFormat: saved.timeFormat,
        });
        toast.success('Preferences saved');
      },
    });
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Preferences</CardTitle>
        <CardDescription>How dates and times are shown to you.</CardDescription>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-5">
          <FormAlert message={update.isError ? formErrorMessage(update.error) : undefined} />
          <TextField
            id="time-zone"
            label="Time zone"
            list="time-zones"
            autoComplete="off"
            hint={`Your browser is in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
            error={errors.timeZone?.message}
            {...register('timeZone')}
          />
          <datalist id="time-zones">
            {zones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
          <div className="space-y-1.5">
            <Label htmlFor="week-start">Week starts on</Label>
            <NativeSelect id="week-start" {...register('weekStart')}>
              <option value="MONDAY">Monday</option>
              <option value="SUNDAY">Sunday</option>
            </NativeSelect>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Time format</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="H24" {...register('timeFormat')} /> 24-hour (09:00)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="H12" {...register('timeFormat')} /> 12-hour (9:00 AM)
            </label>
          </fieldset>
          <p className="rounded-md bg-muted px-3 py-2 text-sm" aria-live="polite">
            Preview: {preview({ weekStart: watch('weekStart'), timeFormat: watch('timeFormat') })}
          </p>
          <Button type="submit" disabled={!isDirty || update.isPending}>
            Save preferences
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
