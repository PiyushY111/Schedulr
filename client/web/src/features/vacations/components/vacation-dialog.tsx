import { zodResolver } from '@hookform/resolvers/zod';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { VACATION_MESSAGE_MAX, vacationCreateSchema } from '@scheduler/shared';
import type { VacationBookingInRange } from '@scheduler/shared';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import {
  formatDayHeading,
  formatSlotTime,
  fromIsoUtc,
  localDateOf,
  parseZone,
} from '../../../lib/time.ts';
import { useCreateVacation } from '../api/vacations.ts';

type Input = z.input<typeof vacationCreateSchema>;
type Output = z.output<typeof vacationCreateSchema>;

interface VacationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Owner-local today: the first date the pickers offer. */
  today: string;
  timeZone: string;
  locale: string;
  hour12: boolean;
}

const FIELDS = ['startDate', 'endDate', 'message'] as const;

/** "Mon, Oct 12, 14:30" in the owner's zone, through the time module only. */
function bookingTime(iso: string, timeZone: string, locale: string, hour12: boolean): string {
  const zone = parseZone(timeZone);
  const day = formatDayHeading(localDateOf(fromIsoUtc(iso), zone), locale);
  return `${day}, ${formatSlotTime(iso, zone, hour12, locale)}`;
}

/**
 * Phase 9 M8: add a vacation (owner-local dates, both inclusive) with an optional message for
 * the booking page. Bookings already inside the range are kept; the dialog lists them.
 */
export function VacationDialog({
  open,
  onOpenChange,
  today,
  timeZone,
  locale,
  hour12,
}: VacationDialogProps) {
  const create = useCreateVacation();
  const [kept, setKept] = React.useState<VacationBookingInRange[] | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { errors },
  } = useForm<Input, unknown, Output>({
    resolver: zodResolver(vacationCreateSchema),
    defaultValues: { startDate: today, endDate: today, message: '' },
  });
  const message = watch('message') ?? '';
  const startDate = watch('startDate');

  const close = () => {
    onOpenChange(false);
    reset({ startDate: today, endDate: today, message: '' });
    setKept(null);
    create.reset();
  };

  const onSubmit = handleSubmit((input) => {
    create.mutate(input, {
      onSuccess: ({ bookingsInRange }) => {
        toast.success('Vacation added');
        if (bookingsInRange.length > 0) setKept(bookingsInRange);
        else close();
      },
      onError: (error) => {
        const fields = serverFieldErrors(error);
        for (const field of FIELDS) {
          const text = fields[field];
          if (text) setError(field, { message: text }, { shouldFocus: true });
        }
      },
    });
  });

  // Field problems sit on their fields; a 409 (overlap) and anything else is the form's alert.
  const onFields =
    create.error instanceof ApiError &&
    create.error.status === 400 &&
    FIELDS.some((field) => serverFieldErrors(create.error)[field] !== undefined);
  const alert = create.isError && !onFields ? formErrorMessage(create.error) : undefined;
  const counterId = 'vacation-message-count';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{kept === null ? 'Add vacation' : 'Vacation added'}</DialogTitle>
          <DialogDescription>
            {kept === null
              ? 'Nobody can book you on these days. Dates are in your time zone.'
              : 'These bookings fall in the new vacation. They were kept: cancel or move them if you need to.'}
          </DialogDescription>
        </DialogHeader>

        {kept !== null ? (
          <div className="space-y-4">
            <Alert variant="warning" role="status">
              {kept.length === 1
                ? '1 existing booking falls in this period.'
                : `${String(kept.length)} existing bookings fall in this period.`}
            </Alert>
            <ul className="space-y-1 text-sm">
              {kept.map((booking) => (
                <li key={booking.uid} className="flex justify-between gap-3">
                  <span className="font-medium">{booking.title}</span>
                  <span className="text-muted-foreground">
                    {bookingTime(booking.startUtc, timeZone, locale, hour12)}
                  </span>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button type="button" onClick={close}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form noValidate className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
            <FormAlert message={alert} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                id="vacation-start"
                label="First day off"
                type="date"
                min={today}
                error={errors.startDate?.message}
                {...register('startDate')}
              />
              <TextField
                id="vacation-end"
                label="Last day off"
                type="date"
                min={startDate || today}
                error={errors.endDate?.message}
                {...register('endDate')}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vacation-message">Message on your booking page (optional)</Label>
              <Textarea
                id="vacation-message"
                rows={3}
                maxLength={VACATION_MESSAGE_MAX}
                aria-invalid={errors.message ? true : undefined}
                aria-describedby={counterId}
                {...register('message')}
              />
              <p id={counterId} className="text-xs text-muted-foreground" aria-live="polite">
                {String(message.length)}/{String(VACATION_MESSAGE_MAX)} characters
              </p>
              {errors.message?.message && (
                <p className="text-sm text-destructive">{errors.message.message}</p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                Add vacation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
