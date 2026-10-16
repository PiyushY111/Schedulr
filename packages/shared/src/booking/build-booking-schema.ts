import { z } from 'zod';

import type { PublicQuestion } from './question-types';

/** `+`, then 8–15 digits (E.164). */
export const E164 = /^\+[1-9]\d{7,14}$/;
export const SHORT_TEXT_MAX = 300;
export const LONG_TEXT_MAX = 5000;
export const NAME_MAX = 100;
export const EMAIL_MAX = 254;
export const NOTES_MAX = 2000;

export interface BuildBookingSchemaInput {
  /** Active questions, in order. */
  questions: readonly PublicQuestion[];
  allowGuests: boolean;
  maxGuests: number;
}

const email = (message = 'Enter a valid email address') =>
  z
    .string()
    .trim()
    .toLowerCase()
    .max(EMAIL_MAX, 'Use a shorter email address')
    .pipe(z.email(message));

/** A blank input means "not answered" for optional questions. */
const blankToUndefined = (value: unknown) =>
  value === '' || value === null || (Array.isArray(value) && value.length === 0)
    ? undefined
    : value;

function requiredAnswerFor(question: PublicQuestion): z.ZodType {
  switch (question.type) {
    case 'SHORT_TEXT':
      return z
        .string()
        .trim()
        .min(1, 'This question is required')
        .max(SHORT_TEXT_MAX, `Use at most ${String(SHORT_TEXT_MAX)} characters`);
    case 'LONG_TEXT':
      return z
        .string()
        .trim()
        .min(1, 'This question is required')
        .max(LONG_TEXT_MAX, `Use at most ${String(LONG_TEXT_MAX)} characters`);
    case 'EMAIL':
      return email();
    case 'PHONE':
      return z
        .string()
        .transform((value) => value.replace(/[\s()-]/g, ''))
        .pipe(z.string().regex(E164, 'Use an international number, like +44 20 7946 0958'));
    case 'SINGLE_SELECT':
      return z.enum(question.options as [string, ...string[]], 'Choose one of the options');
    case 'MULTI_SELECT':
      return z
        .array(z.enum(question.options as [string, ...string[]], 'Choose from the options'))
        .min(1, 'Choose at least one option')
        .refine(
          (values) => new Set(values).size === values.length,
          'Each option can be chosen once',
        );
    case 'CHECKBOX':
      return z.literal(true, 'Please tick this box');
    case 'NUMBER':
      return z.preprocess(blankToUndefined, z.coerce.number('Enter a number'));
  }
}

function optionalAnswerFor(question: PublicQuestion): z.ZodType {
  if (question.type === 'CHECKBOX') return z.boolean().optional();
  return z.preprocess(blankToUndefined, requiredAnswerFor(question).optional());
}

export const answerSchemaFor = (question: PublicQuestion): z.ZodType =>
  question.required ? requiredAnswerFor(question) : optionalAnswerFor(question);

/**
 * The booking form's schema, built from the event's questions. The web app and the API build it
 * from the same input, so they accept exactly the same answers. Unknown answer keys are refused.
 */
export function buildBookingSchema({ questions, allowGuests, maxGuests }: BuildBookingSchemaInput) {
  const guests = allowGuests
    ? z
        .array(email('Enter a valid guest email'))
        .max(maxGuests, `Add at most ${String(maxGuests)} guests`)
    : z.array(z.unknown()).max(0, 'This event does not allow guests');
  return z
    .strictObject({
      name: z
        .string()
        .trim()
        .min(1, 'Enter your name')
        .max(NAME_MAX, `Use at most ${String(NAME_MAX)} characters`),
      email: email(),
      // prefault, not default: a missing value is still parsed (required answers must fail).
      guests: guests.prefault([]),
      answers: z
        .strictObject(
          Object.fromEntries(questions.map((question) => [question.id, answerSchemaFor(question)])),
        )
        .prefault({}),
      notes: z.preprocess(
        blankToUndefined,
        z
          .string()
          .trim()
          .max(NOTES_MAX, `Use at most ${String(NOTES_MAX)} characters`)
          .optional(),
      ),
    })
    .superRefine((value, ctx) => {
      const seen = new Set<string>();
      (value.guests as string[]).forEach((guest, index) => {
        if (guest === value.email) {
          ctx.addIssue({
            code: 'custom',
            path: ['guests', index],
            message: 'You are already invited',
          });
        } else if (seen.has(guest)) {
          ctx.addIssue({
            code: 'custom',
            path: ['guests', index],
            message: 'Duplicate guest email',
          });
        }
        seen.add(guest);
      });
    });
}

export type BookingFormSchema = ReturnType<typeof buildBookingSchema>;
export type BookingFormInput = z.input<BookingFormSchema>;
export type BookingForm = z.output<BookingFormSchema>;
