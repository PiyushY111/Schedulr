import { zodResolver } from '@hookform/resolvers/zod';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { ianaTimeZone } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Label,
  NativeSelect,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ZoneField } from '../../../components/zone-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDeleteSchedule, useSetDefaultSchedule, useUpdateSchedule } from '../api/schedules.ts';
import type { ScheduleDetail, ScheduleSummary } from '../api/schedules.ts';

import { NewScheduleDialog } from './new-schedule-dialog.tsx';

const detailsSchema = z.object({
  name: z.string().trim().min(1, 'Add a name').max(80, 'Use at most 80 characters'),
  timeZone: ianaTimeZone,
});
type Details = z.infer<typeof detailsSchema>;

interface ScheduleHeaderProps {
  schedule: ScheduleDetail;
  schedules: ScheduleSummary[];
}

export function ScheduleHeader({ schedule, schedules }: ScheduleHeaderProps) {
  const navigate = useNavigate();
  const update = useUpdateSchedule(schedule.id);
  const setDefault = useSetDefaultSchedule();
  const remove = useDeleteSchedule();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<Details>({
    resolver: zodResolver(detailsSchema),
    defaultValues: { name: schedule.name, timeZone: schedule.timeZone },
  });
  const zoneChanged = watch('timeZone') !== schedule.timeZone;
  const usedBy = schedules.find((item) => item.id === schedule.id)?.usedBy ?? 0;

  const onSubmit = handleSubmit((values) => {
    update.mutate(values, {
      onSuccess: (saved) => {
        reset({ name: saved.name, timeZone: saved.timeZone });
        toast.success('Schedule saved');
      },
    });
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="schedule-switcher">Schedule</Label>
          <NativeSelect
            id="schedule-switcher"
            className="w-64"
            value={schedule.id}
            onChange={(event) => {
              void navigate(`/app/availability/${event.target.value}`);
            }}
          >
            {schedules.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isDefault ? ' (default)' : ''}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setCreating(true);
          }}
        >
          New schedule
        </Button>
        {schedule.isDefault ? (
          <Badge variant="secondary">Default</Badge>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={setDefault.isPending}
            onClick={() => {
              setDefault.mutate(schedule.id, {
                onSuccess: () => toast.success(`${schedule.name} is now the default`),
                onError: (error) => toast.error(formErrorMessage(error)),
              });
            }}
          >
            Make default
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          disabled={schedule.isDefault}
          aria-describedby={schedule.isDefault ? 'delete-default-hint' : undefined}
          title={schedule.isDefault ? 'The default schedule cannot be deleted' : undefined}
          onClick={() => {
            setConfirmDelete(true);
          }}
        >
          Delete
        </Button>
        {schedule.isDefault && (
          <span id="delete-default-hint" className="sr-only">
            The default schedule cannot be deleted. Make another schedule the default first.
          </span>
        )}
      </div>
      <form
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start"
      >
        <TextField
          id="schedule-name"
          label="Name"
          error={errors.name?.message}
          {...register('name')}
        />
        <ZoneField
          id="schedule-zone"
          label="Time zone"
          error={errors.timeZone?.message}
          hint={zoneChanged ? 'Hours stay the same clock times in the new zone.' : undefined}
          {...register('timeZone')}
        />
        <Button type="submit" className="sm:mt-6" disabled={!isDirty || update.isPending}>
          Save details
        </Button>
      </form>
      <FormAlert message={update.isError ? formErrorMessage(update.error) : undefined} />
      <NewScheduleDialog open={creating} onOpenChange={setCreating} current={schedule} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {schedule.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {usedBy > 0
                ? `${String(usedBy)} event ${usedBy === 1 ? 'type uses' : 'types use'} it; they will use your default schedule.`
                : 'No event types use it.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                remove.mutate(schedule.id, {
                  onSuccess: () => {
                    toast.success('Schedule deleted');
                    void navigate('/app/availability', { replace: true });
                  },
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
