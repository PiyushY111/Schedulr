import { zodResolver } from '@hookform/resolvers/zod';
import { Star } from 'lucide-react';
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
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ZoneField } from '../../../components/zone-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDeleteSchedule, useSetDefaultSchedule, useUpdateSchedule } from '../api/schedules.ts';
import type { ScheduleDetail, ScheduleSummary } from '../api/schedules.ts';

const detailsSchema = z.object({
  name: z.string().trim().min(1, 'Add a name').max(80, 'Use at most 80 characters'),
  timeZone: ianaTimeZone,
});
type Details = z.infer<typeof detailsSchema>;

interface ScheduleSettingsProps {
  schedule: ScheduleDetail;
  schedules: ScheduleSummary[];
}

const usedByText = (count: number) =>
  count === 0
    ? 'No event types use it yet.'
    : `${String(count)} event ${count === 1 ? 'type uses' : 'types use'} it.`;

/** The open schedule's name and zone, whether it is the default, and deleting it. */
export function ScheduleSettings({ schedule, schedules }: ScheduleSettingsProps) {
  const navigate = useNavigate();
  const update = useUpdateSchedule(schedule.id);
  const setDefault = useSetDefaultSchedule();
  const remove = useDeleteSchedule();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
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
    <section aria-labelledby="schedule-settings-title" className="rounded-xl border bg-card">
      <div className="space-y-1 border-b p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="schedule-settings-title" className="text-base font-bold tracking-tight">
            Schedule settings
          </h2>
          {schedule.isDefault && (
            <Badge variant="default">
              <Star className="h-3 w-3 fill-current" aria-hidden="true" />
              Default
            </Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{usedByText(usedBy)}</p>
      </div>

      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4 p-5">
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
        {update.isError && <FormAlert message={formErrorMessage(update.error)} />}
        <Button type="submit" variant="outline" disabled={!isDirty || update.isPending}>
          Save details
        </Button>
      </form>

      <div className="space-y-3 border-t p-5">
        {schedule.isDefault ? (
          <p className="text-sm text-muted-foreground">
            New event types use this schedule. To delete it, make another schedule the default
            first.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              The default schedule is used by new event types.
            </p>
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
              <Star aria-hidden="true" />
              Make default
            </Button>
          </div>
        )}
        <Button
          type="button"
          variant="ghost"
          className="-ml-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={schedule.isDefault}
          aria-describedby={schedule.isDefault ? 'delete-default-hint' : undefined}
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
    </section>
  );
}
