import { zodResolver } from '@hookform/resolvers/zod';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import type { FieldPath, Resolver } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';

import type { BookingConfirmation, BookingRequest, PublicEventPage } from '@scheduler/shared';
import { Button, Label, Textarea } from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { nextSlotsOf, useCreateBooking } from '../api/bookings.ts';
import type { NextSlot } from '../api/bookings.ts';
import { redirectTarget } from '../lib/calendar-links.ts';
import { saveConfirmation } from '../lib/confirmation-store.ts';
import type { ConfirmedBooking } from '../lib/confirmation-store.ts';
import { bookingFormSchema, defaultValuesFor, fieldDomId, fieldNameOf } from '../lib/form-model.ts';
import type { BookingFormOutput, BookingFormValues } from '../lib/form-model.ts';
import { locationChoiceLabels } from '../lib/format.ts';
import { forgetHold } from '../lib/hold-store.ts';
import type { StoredHold } from '../lib/hold-store.ts';
import { AttemptKey } from '../lib/idempotency.ts';
import { leavePage } from '../lib/leave-page.ts';

import { GuestEmailsField } from './guest-emails-field.tsx';
import { QuestionField } from './question-field.tsx';
import { SlotTakenDialog } from './slot-taken-dialog.tsx';

interface BookingFormProps {
  page: PublicEventPage;
  startUtc: string;
  duration: number;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  hold: StoredHold | undefined;
  /** The page's query: prefill (`name`, `email`, `a1`…) comes from here. */
  params: URLSearchParams;
  /** A time from the "just booked" dialog was picked: show it in the URL too. */
  onSlotChange: (startUtc: string) => void;
}

/** Codes meaning "this time is gone" without alternatives to offer. */
const GONE = new Set(['SLOT_UNAVAILABLE', 'SLOT_HELD', 'BOOKING_LIMIT_REACHED']);

interface ServerIssue {
  path: (string | number)[];
  message: string;
}

function issuesOf(error: ApiError): ServerIssue[] {
  const issues = (error.details as { body?: { issues?: unknown } } | undefined)?.body?.issues;
  if (!Array.isArray(issues)) return [];
  return issues.filter(
    (issue): issue is ServerIssue =>
      Array.isArray((issue as ServerIssue).path) &&
      typeof (issue as ServerIssue).message === 'string',
  );
}

/**
 * The invitee's details, generated from the event's questions and validated with the same
 * schema the API uses. One Idempotency-Key per attempt, reused if the network drops.
 */
export function BookingForm({
  page,
  startUtc,
  duration,
  zone,
  hour12,
  locale,
  hold,
  params,
  onSlotChange,
}: BookingFormProps) {
  const { host, event } = page;
  const navigate = useNavigate();
  const create = useCreateBooking();
  const attempt = React.useRef(new AttemptKey());
  const [formError, setFormError] = React.useState<string>();
  const [taken, setTaken] = React.useState<NextSlot[]>();
  const schema = React.useMemo(() => bookingFormSchema(page), [page]);
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    // The schema's input type is looser (unknown answers); the values fed to it are these.
    resolver: zodResolver(schema) as Resolver<BookingFormValues, unknown, BookingFormOutput>,
    defaultValues: defaultValuesFor(page, params),
  });
  const { register, control, formState, watch } = form;
  const locationIndex = watch('locationIndex');
  const kinds = event.locationKinds;
  const locationOptions = locationChoiceLabels(kinds);

  const succeed = (confirmation: BookingConfirmation, inviteeName: string) => {
    forgetHold(host.username, event.slug);
    const external = redirectTarget(event.redirectUrl, confirmation, inviteeName);
    if (external !== undefined) {
      leavePage(external);
      return;
    }
    const state: ConfirmedBooking = {
      confirmation,
      hostName: host.name,
      hostZone: host.timeZone,
      rescheduled: false,
      hour12,
    };
    saveConfirmation(state);
    void navigate(`/booking/${encodeURIComponent(confirmation.uid)}/confirmed`, { state });
  };

  const applyServerIssues = (error: ApiError) => {
    const issues = issuesOf(error);
    const fallback = Object.entries(serverFieldErrors(error)).map(([path, message]) => ({
      path: path.split('.'),
      message,
    }));
    const found = issues.length > 0 ? issues : fallback;
    for (const issue of found) {
      form.setError(fieldNameOf(issue.path) as FieldPath<BookingFormValues>, {
        type: 'server',
        message: issue.message,
      });
    }
    const first = found[0];
    if (first) document.getElementById(fieldDomId(fieldNameOf(first.path)))?.focus();
  };

  const book = async (values: BookingFormOutput, start: string, holdId: string | undefined) => {
    setFormError(undefined);
    const body: BookingRequest = {
      startUtc: start,
      durationMin: duration,
      timeZone: zone,
      locationIndex: values.locationIndex,
      ...(values.inviteePhone === undefined ? {} : { inviteePhone: values.inviteePhone }),
      ...(holdId === undefined ? {} : { holdId }),
      form: values.form,
    };
    const idempotencyKey = attempt.current.for(body);
    try {
      const confirmation = await create.mutateAsync({
        username: host.username,
        slug: event.slug,
        body,
        idempotencyKey,
      });
      attempt.current.settle();
      succeed(confirmation, values.form.name);
    } catch (error) {
      // No answer (network) or a server fault: the same attempt may have gone through, so a
      // retry keeps the key and gets that booking back instead of making a second one.
      if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
        setFormError(`${formErrorMessage(error)} Your details are kept: press Book again.`);
        return;
      }
      attempt.current.settle();
      if (error.code === 'SLOT_TAKEN') setTaken(nextSlotsOf(error.details));
      else if (GONE.has(error.code)) setFormError(`${error.message} Please pick another time.`);
      else if (error.code === 'VALIDATION_FAILED') {
        setFormError('Please check the highlighted fields.');
        applyServerIssues(error);
      } else setFormError(formErrorMessage(error));
    }
  };

  const submit = form.handleSubmit((values) => book(values, startUtc, hold?.holdId));

  return (
    <form noValidate className="space-y-5" onSubmit={(e) => void submit(e)}>
      <FormAlert message={formError} />
      <TextField
        id={fieldDomId('form.name')}
        label="Name"
        autoComplete="name"
        required
        error={formState.errors.form?.name?.message}
        {...register('form.name')}
      />
      <TextField
        id={fieldDomId('form.email')}
        label="Email"
        type="email"
        autoComplete="email"
        required
        error={formState.errors.form?.email?.message}
        {...register('form.email')}
      />
      {event.allowGuests && event.maxGuests > 0 && (
        <GuestEmailsField control={control} maxGuests={event.maxGuests} />
      )}
      {kinds.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Location</legend>
          {kinds.map((kind, index) => {
            const id = `${fieldDomId('locationIndex')}-${String(index)}`;
            return (
              <div key={kind + String(index)} className="flex items-center gap-2">
                <input
                  id={id}
                  type="radio"
                  className="h-4 w-4"
                  value={index}
                  checked={locationIndex === index}
                  onChange={() => {
                    form.setValue('locationIndex', index);
                  }}
                />
                <Label htmlFor={id} className="font-normal">
                  {locationOptions[index]}
                </Label>
              </div>
            );
          })}
        </fieldset>
      )}
      {kinds[locationIndex] === 'phone_host_calls' && (
        <TextField
          id={fieldDomId('inviteePhone')}
          label="Phone number"
          type="tel"
          autoComplete="tel"
          required
          hint="The host will call you on this number."
          error={formState.errors.inviteePhone?.message}
          {...register('inviteePhone')}
        />
      )}
      {event.questions.map((question) => (
        <QuestionField key={question.id} question={question} control={control} />
      ))}
      <div className="space-y-1.5">
        <Label htmlFor={fieldDomId('form.notes')}>
          Anything to help prepare?
          <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id={fieldDomId('form.notes')}
          aria-invalid={formState.errors.form?.notes ? true : undefined}
          {...register('form.notes')}
        />
        {formState.errors.form?.notes?.message && (
          <p className="text-sm text-destructive">{formState.errors.form.notes.message}</p>
        )}
      </div>
      <Button type="submit" className="w-full" disabled={create.isPending}>
        {create.isPending ? 'Booking…' : 'Book'}
      </Button>
      <SlotTakenDialog
        open={taken !== undefined}
        slots={taken ?? []}
        zone={zone}
        hour12={hour12}
        locale={locale}
        pending={create.isPending}
        onClose={() => {
          setTaken(undefined);
        }}
        onPick={(slot) => {
          setTaken(undefined);
          onSlotChange(slot.startUtc);
          void form.handleSubmit((values) => book(values, slot.startUtc, undefined))();
        }}
      />
    </form>
  );
}
