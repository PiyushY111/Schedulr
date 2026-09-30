import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { ianaTimeZone } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ZoneField } from '../../../components/zone-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useCreateSchedule } from '../api/schedules.ts';
import type { ScheduleView } from '../api/schedules.ts';

const schema = z.object({
  name: z.string().trim().min(1, 'Add a name').max(80, 'Use at most 80 characters'),
  timeZone: ianaTimeZone,
  copy: z.boolean(),
});
type Values = z.infer<typeof schema>;

interface NewScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Offered as the source of the weekly hours; absent when there is no schedule yet. */
  current?: ScheduleView | undefined;
}

export function NewScheduleDialog({ open, onOpenChange, current }: NewScheduleDialogProps) {
  const navigate = useNavigate();
  const create = useCreateSchedule();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      timeZone: current?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      copy: current !== undefined,
    },
  });

  const onSubmit = handleSubmit(({ name, timeZone, copy }) => {
    create.mutate(
      { name, timeZone, ...(copy && current ? { copyFromId: current.id } : {}) },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} created`);
          onOpenChange(false);
          reset();
          void navigate(`/app/availability/${saved.id}`);
        },
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New schedule</DialogTitle>
          <DialogDescription>
            A named set of weekly hours you can give to event types.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
          <FormAlert message={create.isError ? formErrorMessage(create.error) : undefined} />
          <TextField
            id="new-schedule-name"
            label="Name"
            error={errors.name?.message}
            {...register('name')}
          />
          <ZoneField
            id="new-schedule-zone"
            label="Time zone"
            error={errors.timeZone?.message}
            {...register('timeZone')}
          />
          {current && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" {...register('copy')} />
              Copy the weekly hours of {current.name}
            </label>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
