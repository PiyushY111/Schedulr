import type { Control } from 'react-hook-form';
import { z } from 'zod';

import { buildBookingSchema, E164, parsePrefill } from '@scheduler/shared';
import type { BookingForm, PublicEventPage, PublicQuestion } from '@scheduler/shared';

export type AnswerValue = string | string[] | boolean | number;

/** What the form edits: the shared booking form, plus where to meet. */
export interface BookingFormValues {
  form: {
    name: string;
    email: string;
    guests: string[];
    answers: Record<string, AnswerValue>;
    notes: string;
  };
  locationIndex: number;
  inviteePhone: string;
}

export type BookingFormControl = Control<BookingFormValues, unknown, BookingFormOutput>;

export interface BookingFormOutput {
  form: BookingForm;
  locationIndex: number;
  inviteePhone: string | undefined;
}

const PHONE_SEPARATORS = /[\s()-]/g;

/**
 * The shared `buildBookingSchema` (the API validates with the same one) wrapped with the
 * location choice; a phone number is required only when the host calls the invitee.
 */
export function bookingFormSchema(page: PublicEventPage) {
  const kinds = page.event.locationKinds;
  return z
    .object({
      form: buildBookingSchema(page.event),
      locationIndex: z.int(),
      inviteePhone: z.string(),
    })
    .superRefine((value, ctx) => {
      if (kinds[value.locationIndex] !== 'phone_host_calls') return;
      if (!E164.test(value.inviteePhone.replace(PHONE_SEPARATORS, ''))) {
        ctx.addIssue({
          code: 'custom',
          path: ['inviteePhone'],
          message: 'Use an international number, like +44 20 7946 0958',
        });
      }
    })
    .transform((value): BookingFormOutput => ({
      form: value.form,
      locationIndex: value.locationIndex,
      inviteePhone:
        kinds[value.locationIndex] === 'phone_host_calls'
          ? value.inviteePhone.replace(PHONE_SEPARATORS, '')
          : undefined,
    }));
}

const emptyAnswer = (question: PublicQuestion): AnswerValue => {
  if (question.type === 'CHECKBOX') return false;
  if (question.type === 'MULTI_SELECT') return [];
  return '';
};

/** Blank answers for every question, overlaid with the deep-link prefill (`?name=&a1=…`). */
export function defaultValuesFor(
  page: PublicEventPage,
  params: URLSearchParams,
): BookingFormValues {
  const prefill = parsePrefill(params, page.event.questions);
  const answers = Object.fromEntries(
    page.event.questions.map((question) => [
      question.id,
      prefill.answers[question.id] ?? emptyAnswer(question),
    ]),
  );
  return {
    form: {
      name: prefill.name ?? '',
      email: prefill.email ?? '',
      guests: [],
      answers,
      notes: '',
    },
    locationIndex: 0,
    inviteePhone: '',
  };
}

/** A server issue path (`['form', 'answers', id]`) as the form field name (`form.answers.id`). */
export const fieldNameOf = (path: readonly (string | number)[]): string => path.join('.');

/** DOM id of a form field, for labels and focusing. */
export const fieldDomId = (name: string): string => `booking-${name.replaceAll('.', '-')}`;

const isAnswer = (value: unknown): value is AnswerValue =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  (Array.isArray(value) && value.every((item) => typeof item === 'string'));

/**
 * Phase 10 M3 (D2): the form filled from the cancelled booking (name, email, answers to questions
 * that still exist); everything else stays as it was.
 */
export function withRescheduleRequest(
  values: BookingFormValues,
  request: { name: string; email: string; answers: Record<string, unknown> },
): BookingFormValues {
  const answers = { ...values.form.answers };
  for (const id of Object.keys(answers)) {
    const previous = request.answers[id];
    if (isAnswer(previous)) answers[id] = previous;
  }
  return { ...values, form: { ...values.form, name: request.name, email: request.email, answers } };
}
