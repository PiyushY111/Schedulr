import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import type { FieldPath, Resolver } from 'react-hook-form';

import type { Me, OwnerBookingRefusalDetails, PublicEventPage } from '@scheduler/shared';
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
  NativeSelect,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { toIsoUtc } from '../../../lib/time.ts';
import { publicEventQuery } from '../../booking/api/queries.ts';
import { GuestEmailsField } from '../../booking/components/guest-emails-field.tsx';
import { QuestionField } from '../../booking/components/question-field.tsx';
import {
  bookingFormSchema,
  defaultValuesFor,
  fieldDomId,
  fieldNameOf,
} from '../../booking/lib/form-model.ts';
import type { BookingFormOutput, BookingFormValues } from '../../booking/lib/form-model.ts';
import { AttemptKey } from '../../booking/lib/idempotency.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { useOwnerBooking } from '../api/calendar.ts';
import { timeRange } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

export interface BookingDraft {
  start: number;
  minutes: number;
}

interface OwnerBookingDialogProps {
  draft: BookingDraft | null;
  me: Me;
  format: DisplayFormat;
  onClose: () => void;
}

interface Issue {
  path: (string | number)[];
  message: string;
}

const issuesOf = (error: unknown): Issue[] => {
  if (!(error instanceof ApiError)) return [];
  const issues = (error.details as { body?: { issues?: unknown } } | undefined)?.body?.issues;
  return Array.isArray(issues) ? (issues as Issue[]) : [];
};

/** A 409 the owner may override with "Book anyway" (rules, hours, limits, busy time). */
function overridable(error: unknown): OwnerBookingRefusalDetails | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const details = error.details as Partial<OwnerBookingRefusalDetails> | undefined;
  return details?.overridable === true ? (details as OwnerBookingRefusalDetails) : null;
}

function BookingFields({
  page,
  eventTypeId,
  draft,
  me,
  onDone,
  onCancel,
}: {
  page: PublicEventPage;
  eventTypeId: string;
  draft: BookingDraft;
  me: Me;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { event } = page;
  const schema = React.useMemo(() => bookingFormSchema(page), [page]);
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    resolver: zodResolver(schema) as Resolver<BookingFormValues, unknown, BookingFormOutput>,
    defaultValues: defaultValuesFor(page, new URLSearchParams()),
  });
  const { register, control, formState, handleSubmit } = form;
  const [duration, setDuration] = React.useState(
    event.durations.includes(draft.minutes) ? draft.minutes : event.defaultDuration,
  );
  const book = useOwnerBooking();
  const attempt = React.useRef(new AttemptKey());
  const [refusal, setRefusal] = React.useState<{
    details: OwnerBookingRefusalDetails;
    message: string;
    output: BookingFormOutput;
  } | null>(null);

  const send = (output: BookingFormOutput, override: boolean) => {
    const body = {
      eventTypeId,
      startUtc: toIsoUtc(draft.start),
      durationMin: duration,
      // The owner's zone: the invitee can see the meeting in theirs from the email.
      timeZone: me.timeZone,
      locationIndex: output.locationIndex,
      ...(output.inviteePhone === undefined ? {} : { inviteePhone: output.inviteePhone }),
      form: output.form,
      ...(override ? { override: true } : {}),
    };
    book.mutate(
      { body, key: attempt.current.for(body) },
      {
        onSuccess: () => {
          attempt.current.settle();
          toast.success(`Booked ${output.form.name}. They get a confirmation email.`);
          onDone();
        },
        onError: (error) => {
          attempt.current.settle();
          const details = overridable(error);
          if (details !== null && error instanceof ApiError) {
            setRefusal({ details, message: error.message, output });
            return;
          }
          for (const issue of issuesOf(error)) {
            form.setError(fieldNameOf(issue.path) as FieldPath<BookingFormValues>, {
              type: 'server',
              message: issue.message,
            });
          }
        },
      },
    );
  };

  const fieldIssues = issuesOf(book.error).length > 0;
  const alert =
    book.isError && refusal === null && !fieldIssues ? formErrorMessage(book.error) : undefined;

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) =>
        void handleSubmit((output) => {
          setRefusal(null);
          send(output, false);
        })(event)
      }
    >
      <FormAlert message={alert} />
      {refusal !== null && (
        <Alert variant="warning" role="alert" className="space-y-2">
          <p>{refusal.message}.</p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={book.isPending}
              onClick={() => {
                send(refusal.output, true);
              }}
            >
              Book anyway
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setRefusal(null);
              }}
            >
              Change it
            </Button>
          </div>
        </Alert>
      )}
      {event.durations.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor="owner-booking-duration">Length</Label>
          <NativeSelect
            id="owner-booking-duration"
            value={String(duration)}
            onChange={(change) => {
              setDuration(Number(change.target.value));
              setRefusal(null);
            }}
          >
            {event.durations.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} min
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <TextField
        id={fieldDomId('form.name')}
        label="Invitee name"
        autoComplete="off"
        error={formState.errors.form?.name?.message}
        {...register('form.name')}
      />
      <TextField
        id={fieldDomId('form.email')}
        label="Invitee email"
        type="email"
        autoComplete="off"
        error={formState.errors.form?.email?.message}
        {...register('form.email')}
      />
      {/* The first location is used; "the host calls you" needs the invitee's number. */}
      {event.locationKinds[0] === 'phone_host_calls' && (
        <TextField
          id={fieldDomId('inviteePhone')}
          label="Invitee phone number"
          type="tel"
          autoComplete="off"
          error={formState.errors.inviteePhone?.message}
          {...register('inviteePhone')}
        />
      )}
      {event.allowGuests && <GuestEmailsField control={control} maxGuests={event.maxGuests} />}
      {event.questions.map((question) => (
        <QuestionField key={question.id} question={question} control={control} />
      ))}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={book.isPending}>
          Book
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Phase 9 M9 "Book someone": pick an event type and fill in the invitee's form (the shared
 * booking schema, as on the booking page). What the booking page would refuse comes back with
 * "Book anyway"; a second booking at the same time is always refused.
 */
export function OwnerBookingDialog({ draft, me, format, onClose }: OwnerBookingDialogProps) {
  const eventTypes = useQuery({ ...eventTypesQueryOptions, enabled: draft !== null });
  const bookable = (eventTypes.data ?? []).filter((eventType) => eventType.active);
  const [picked, setPicked] = React.useState<string | undefined>(undefined);
  const eventType = bookable.find((option) => option.id === picked) ?? bookable[0];
  const page = useQuery({
    ...publicEventQuery(me.username, eventType?.slug ?? ''),
    enabled: draft !== null && eventType !== undefined,
  });
  const close = () => {
    setPicked(undefined);
    onClose();
  };

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Book someone</DialogTitle>
          <DialogDescription>
            {draft === null
              ? ''
              : timeRange(
                  toIsoUtc(draft.start),
                  toIsoUtc(draft.start + draft.minutes * 60_000),
                  format,
                )}
          </DialogDescription>
        </DialogHeader>
        {eventTypes.isPending ? (
          <Skeleton className="h-40 w-full" aria-label="Loading event types" />
        ) : bookable.length === 0 || eventType === undefined ? (
          <p className="text-sm text-muted-foreground">
            Turn on an event type first: bookings are always for one of them.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="owner-booking-event">Event type</Label>
              <NativeSelect
                id="owner-booking-event"
                value={eventType.id}
                onChange={(change) => {
                  setPicked(change.target.value);
                }}
              >
                {bookable.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {page.isError ? (
              <FormAlert message={formErrorMessage(page.error)} />
            ) : page.data === undefined || draft === null ? (
              <Skeleton className="h-48 w-full" aria-label="Loading the booking form" />
            ) : (
              <BookingFields
                key={eventType.id}
                page={page.data}
                eventTypeId={eventType.id}
                draft={draft}
                me={me}
                onDone={close}
                onCancel={close}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
