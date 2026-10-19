import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import type { FieldPath, Resolver } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';

import type {
  BookingConfirmation,
  BookingRequest,
  BotCheck,
  PublicEventPage,
  RecurrenceRequest,
} from '@scheduler/shared';
import { Button, Label, Textarea } from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { useSecondsUntil } from '../../../lib/use-seconds-until.ts';
import { useBookingPaths, useEmbed } from '../../embed/embed-context.ts';
import { nextSlotsOf, useCreateBooking } from '../api/bookings.ts';
import type { NextSlot } from '../api/bookings.ts';
import { publicEventQuery, publicLinkQuery, publicSnippetQuery } from '../api/queries.ts';
import { useRescheduleRequest } from '../api/reschedule-request.ts';
import { seriesConflictsOf } from '../api/series.ts';
import { redirectTarget } from '../lib/calendar-links.ts';
import { saveConfirmation } from '../lib/confirmation-store.ts';
import type { ConfirmedBooking } from '../lib/confirmation-store.ts';
import {
  bookingFormSchema,
  defaultValuesFor,
  fieldDomId,
  fieldNameOf,
  withRescheduleRequest,
} from '../lib/form-model.ts';
import type { BookingFormOutput, BookingFormValues } from '../lib/form-model.ts';
import { locationChoiceLabels } from '../lib/format.ts';
import { forgetHold } from '../lib/hold-store.ts';
import type { StoredHold } from '../lib/hold-store.ts';
import { AttemptKey } from '../lib/idempotency.ts';
import { leavePage, leaveTopPage } from '../lib/leave-page.ts';
import { describeWhen } from '../lib/when.ts';

import { GuestEmailsField } from './guest-emails-field.tsx';
import { HoneypotField } from './honeypot-field.tsx';
import { QuestionField } from './question-field.tsx';
import { RecurringOptions } from './recurring-options.tsx';
import { SlotTakenDialog } from './slot-taken-dialog.tsx';
import { TurnstileWidget } from './turnstile-widget.tsx';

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
  /** Phase 11 M2: book through this single-use link. */
  linkToken?: string | undefined;
  /** Phase 11 M6: book `startUtc` through this snippet link (another time books normally). */
  snippetToken?: string | undefined;
  /** Phase 13 M6: claim a waitlist offer (the time it holds, or one of that day's). */
  waitlistToken?: string | undefined;
}

/** Phase 11 M2/M6: the single-use or snippet link can no longer book (410). */
const LINK_GONE = new Set([
  'LINK_USED',
  'LINK_EXPIRED',
  'LINK_REVOKED',
  'SNIPPET_INVALID',
  'OFFER_EXPIRED',
]);

/** Codes meaning "this time is gone" without alternatives to offer. */
const GONE = new Set(['SLOT_UNAVAILABLE', 'SLOT_HELD', 'BOOKING_LIMIT_REACHED']);
const MS_PER_SECOND = 1000;
/** Retry-After was missing: wait this long before allowing another attempt. */
const DEFAULT_RETRY_SEC = 30;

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

function hasFieldIssues(error: ApiError): boolean {
  return issuesOf(error).length > 0 || Object.keys(serverFieldErrors(error)).length > 0;
}

function submitLabel(
  pending: boolean,
  retrySeconds: number,
  recurrence: RecurrenceRequest | null,
): string {
  if (pending) return 'Booking…';
  if (retrySeconds > 0) return `Try again in ${String(retrySeconds)}s`;
  return recurrence === null ? 'Book' : `Book ${String(recurrence.count)} meetings`;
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
  linkToken,
  snippetToken,
  waitlistToken,
}: BookingFormProps) {
  const { host, event } = page;
  const botCheck = page.botCheck ?? null;
  const navigate = useNavigate();
  const embed = useEmbed();
  const paths = useBookingPaths();
  const queryClient = useQueryClient();
  const create = useCreateBooking();
  const attempt = React.useRef(new AttemptKey());
  const honeypot = React.useRef<HTMLInputElement>(null);
  const [formError, setFormError] = React.useState<string>();
  const [taken, setTaken] = React.useState<NextSlot[]>();
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = React.useState(0);
  const [retryAt, setRetryAt] = React.useState<number>();
  const retrySeconds = useSecondsUntil(retryAt);
  const turnstileSiteKey = botCheck?.turnstileSiteKey ?? null;
  const needsTurnstile = turnstileSiteKey !== null;
  const schema = React.useMemo(() => bookingFormSchema(page), [page]);
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    // The schema's input type is looser (unknown answers); the values fed to it are these.
    resolver: zodResolver(schema) as Resolver<BookingFormValues, unknown, BookingFormOutput>,
    defaultValues: defaultValuesFor(page, params),
  });
  const { register, control, formState, watch } = form;
  // Phase 10 M3 (D2): booked from the owner's "please pick a new time" email.
  const requestToken = params.get('rescheduleRequest');
  /** Phase 13 M4: a routed link's opaque token (`rs`): the booking links its submission. */
  const routingToken = params.get('rs');
  const rescheduleRequest = useRescheduleRequest(requestToken);
  // Phase 13 M5: a series is booked on the event's own page only (not a private link or a
  // "pick a new time" request).
  const canRepeat =
    event.recurring.enabled &&
    linkToken === undefined &&
    snippetToken === undefined &&
    waitlistToken === undefined &&
    requestToken === null;
  const [chosenRecurrence, setRecurrence] = React.useState<RecurrenceRequest | null>(null);
  const recurrence = canRepeat ? chosenRecurrence : null;
  const [seriesBookable, setSeriesBookable] = React.useState<boolean | null>(null);
  const requestData = rescheduleRequest.data;
  React.useEffect(() => {
    // Fill in the cancelled booking's details once they arrive, unless the invitee started typing.
    if (requestData === undefined || form.formState.isDirty) return;
    form.reset(withRescheduleRequest(form.getValues(), requestData));
  }, [requestData, form]);
  const locationIndex = watch('locationIndex');
  const kinds = event.locationKinds;
  const locationOptions = locationChoiceLabels(kinds);

  const succeed = (confirmation: BookingConfirmation, inviteeName: string) => {
    forgetHold(host.username, event.slug);
    // Phase 12 M4: an embed tells its host page (no PII) and stays in the frame unless the host
    // asked to follow the event's redirect in the top window.
    embed?.completed({
      bookingUid: confirmation.uid,
      eventSlug: event.slug,
      startUtc: confirmation.startUtc,
      status: confirmation.status,
    });
    const external = redirectTarget(event.redirectUrl, confirmation, inviteeName);
    if (external !== undefined && embed === null) {
      leavePage(external);
      return;
    }
    if (external !== undefined && embed?.redirectTop === true && leaveTopPage(external)) return;
    const state: ConfirmedBooking = {
      confirmation,
      hostName: host.name,
      hostZone: host.timeZone,
      rescheduled: false,
      hour12,
    };
    saveConfirmation(state);
    void navigate(paths.confirmed(confirmation.uid), { state });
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

  /** The bot fields for this submit (Phase 8 M2); undefined when the API wants none. */
  const botFields = (): BotCheck | undefined => {
    if (botCheck === null) return undefined;
    const website = honeypot.current?.value ?? '';
    return {
      formToken: botCheck.formToken,
      ...(turnstileToken === null ? {} : { turnstileToken }),
      ...(website === '' ? {} : { website }),
    };
  };

  /** The page query that carries the bot check (a fresh one covers an expired form). */
  const botCheckSourceKey = () => {
    if (snippetToken !== undefined) return publicSnippetQuery(snippetToken).queryKey;
    if (linkToken !== undefined) return publicLinkQuery(linkToken).queryKey;
    return publicEventQuery(host.username, event.slug).queryKey;
  };

  /** A Turnstile token is single-use: after any failed submit, solve a fresh one. */
  const resetBotCheck = () => {
    if (!needsTurnstile) return;
    setTurnstileToken(null);
    setTurnstileReset((count) => count + 1);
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
      ...(requestData === undefined || requestToken === null
        ? {}
        : { rescheduleRequestToken: requestToken }),
      ...(routingToken === null || routingToken === '' ? {} : { routingToken }),
      ...(recurrence === null ? {} : { recurrence }),
      form: values.form,
    };
    const idempotencyKey = attempt.current.for(body);
    try {
      const confirmation = await create.mutateAsync({
        username: host.username,
        slug: event.slug,
        body,
        bot: botFields(),
        idempotencyKey,
        singleUseToken: linkToken,
        // The snippet link is for its own time only: an alternative books the event normally.
        shareSnippetToken: start === startUtc ? snippetToken : undefined,
        waitlistToken,
      });
      attempt.current.settle();
      succeed(confirmation, values.form.name);
    } catch (error) {
      resetBotCheck();
      // No answer (network) or a server fault: the same attempt may have gone through, so a
      // retry keeps the key and gets that booking back instead of making a second one.
      if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
        setFormError(`${formErrorMessage(error)} Your details are kept: press Book again.`);
        return;
      }
      attempt.current.settle();
      const startError = serverFieldErrors(error).startUtc;
      if (LINK_GONE.has(error.code)) setFormError(`${error.message}.`);
      else if (startError !== undefined) setFormError(`${startError}.`);
      else if (error.code === 'SERIES_CONFLICT') {
        const dates = seriesConflictsOf(error.details).map(({ startUtc: at }) => {
          const when = describeWhen(at, at, zone, hour12, locale);
          return when.day;
        });
        setFormError(
          `Nothing was booked: ${dates.length > 0 ? dates.join(', ') : 'some dates'} ${dates.length === 1 ? 'is' : 'are'} no longer free. Choose fewer meetings or another time.`,
        );
        void queryClient.invalidateQueries({
          queryKey: ['public', host.username, event.slug, 'series-preview'],
        });
      } else if (error.code === 'SLOT_TAKEN' || error.code === 'SEATS_FULL')
        setTaken(nextSlotsOf(error.details));
      else if (GONE.has(error.code)) setFormError(`${error.message} Please pick another time.`);
      else if (error.code === 'RATE_LIMITED') {
        const seconds = error.retryAfterSec ?? DEFAULT_RETRY_SEC;
        setRetryAt(now() + seconds * MS_PER_SECOND);
        setFormError('Too many booking attempts from your connection. Please wait a moment.');
      } else if (error.code === 'VALIDATION_FAILED' && !hasFieldIssues(error)) {
        // The bot guard never says which check failed. A fresh page token covers an expired form.
        setFormError('Please try again.');
        void queryClient.invalidateQueries({
          queryKey: botCheckSourceKey(),
        });
      } else if (error.code === 'VALIDATION_FAILED') {
        setFormError('Please check the highlighted fields.');
        applyServerIssues(error);
      } else setFormError(formErrorMessage(error));
    }
  };

  const submit = form.handleSubmit((values) => book(values, startUtc, hold?.holdId));

  return (
    <form noValidate className="relative space-y-5" onSubmit={(e) => void submit(e)}>
      {requestData !== undefined && (
        <p role="status" className="rounded-md border bg-muted/40 p-3 text-sm">
          {`${host.name} asked you to pick a new time. Your details are filled in.`}
          {requestData.message !== null && (
            <span className="mt-1 block italic">“{requestData.message}”</span>
          )}
        </p>
      )}
      {rescheduleRequest.isError && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          This link to pick a new time has expired. You can still book a time below.
        </p>
      )}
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
      {canRepeat && (
        <RecurringOptions
          page={page}
          startUtc={startUtc}
          duration={duration}
          zone={zone}
          hour12={hour12}
          locale={locale}
          value={recurrence}
          onChange={setRecurrence}
          onBookable={setSeriesBookable}
        />
      )}
      {botCheck !== null && <HoneypotField ref={honeypot} />}
      {turnstileSiteKey !== null && (
        <TurnstileWidget
          siteKey={turnstileSiteKey}
          cData={event.slug}
          resetKey={turnstileReset}
          onToken={setTurnstileToken}
        />
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={
          create.isPending ||
          retrySeconds > 0 ||
          (needsTurnstile && turnstileToken === null) ||
          (recurrence !== null && seriesBookable === false)
        }
      >
        {submitLabel(create.isPending, retrySeconds, recurrence)}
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
