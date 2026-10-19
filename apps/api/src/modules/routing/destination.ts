import { z } from 'zod';

import { UTM_KEYS } from '@scheduler/routing';
import type { RoutingAnswers, RoutingSubmit, RoutingTarget } from '@scheduler/routing';
import { answerSchemaFor, emailSchema, NAME_MAX } from '@scheduler/shared';
import type { PublicQuestion } from '@scheduler/shared';

/** The opaque submission token in a routed booking link (`?rs=`). */
export const ROUTING_TOKEN_PARAM = 'rs';

const nameSchema = z.string().trim().min(1).max(NAME_MAX);

export interface BookingLinkInput {
  webUrl: string;
  username: string;
  eventSlug: string;
  /** The event's active questions, in order (prefill uses `aN` = the N-th question). */
  questions: readonly PublicQuestion[];
  prefill: Extract<RoutingTarget, { type: 'event_type' }>['prefill'];
  answers: RoutingAnswers;
  token: string;
}

/** A routed answer as the booking question would take it, or undefined (then not prefilled). */
function questionValue(question: PublicQuestion, value: unknown): string[] | undefined {
  // Through the booking form's own schema: what it would refuse is never prefilled (Phase 6).
  const parsed = answerSchemaFor({ ...question, required: true }).safeParse(value);
  if (!parsed.success) return undefined;
  const data: unknown = parsed.data;
  if (Array.isArray(data)) return data.map(String);
  return [String(data)];
}

/**
 * Phase 13 M4: the event's booking page, prefilled from the mapped answers. Each value passes the
 * same validation the booking itself will run (`buildBookingSchema`): a bad email, an unknown
 * option or an over-long answer is dropped, never prefilled.
 */
export function bookingLink(input: BookingLinkInput): string {
  const url = new URL(
    `/${encodeURIComponent(input.username)}/${encodeURIComponent(input.eventSlug)}`,
    input.webUrl,
  );
  for (const [fieldId, destination] of Object.entries(input.prefill)) {
    const value = input.answers[fieldId];
    if (destination === 'name') {
      const name = nameSchema.safeParse(value);
      if (name.success) url.searchParams.set('name', name.data);
    } else if (destination === 'email') {
      const email = emailSchema.safeParse(value);
      if (email.success) url.searchParams.set('email', email.data);
    } else {
      const index = input.questions.findIndex((question) => question.id === destination);
      const question = input.questions[index];
      const values = question === undefined ? undefined : questionValue(question, value);
      for (const item of values ?? []) url.searchParams.append(`a${String(index + 1)}`, item);
    }
  }
  url.searchParams.set(ROUTING_TOKEN_PARAM, input.token);
  return url.toString();
}

/**
 * An external target: the stored https URL as is (answers never go into it), plus the visitor's
 * own `utm_*` params when the target passes them on.
 */
export function externalLink(
  target: Extract<RoutingTarget, { type: 'external_url' }>,
  utm: RoutingSubmit['utm'],
): string {
  const url = new URL(target.url);
  if (!target.passUtm || utm === undefined) return url.toString();
  for (const key of UTM_KEYS) {
    const value = utm[key];
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  return url.toString();
}
