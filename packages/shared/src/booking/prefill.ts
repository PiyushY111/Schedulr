import { EMAIL_MAX, LONG_TEXT_MAX, NAME_MAX, SHORT_TEXT_MAX } from './build-booking-schema';
import type { PublicQuestion } from './question-types';

export interface BookingPrefill {
  name?: string;
  email?: string;
  answers: Record<string, string | string[] | boolean | number>;
}

const LIMITS: Partial<Record<PublicQuestion['type'], number>> = {
  SHORT_TEXT: SHORT_TEXT_MAX,
  LONG_TEXT: LONG_TEXT_MAX,
  EMAIL: EMAIL_MAX,
  PHONE: 20,
};

function answerFrom(
  question: PublicQuestion,
  values: string[],
): string | string[] | boolean | number | undefined {
  const [first] = values;
  if (first === undefined) return undefined;
  switch (question.type) {
    case 'SINGLE_SELECT':
      return question.options.includes(first) ? first : undefined;
    case 'MULTI_SELECT': {
      const chosen = [...new Set(values.filter((value) => question.options.includes(value)))];
      return chosen.length > 0 ? chosen : undefined;
    }
    case 'CHECKBOX':
      return first === 'true' || first === '1' || first === 'yes' ? true : undefined;
    case 'NUMBER': {
      const number = Number(first);
      return first.trim() !== '' && Number.isFinite(number) ? number : undefined;
    }
    default:
      return first.slice(0, LIMITS[question.type] ?? SHORT_TEXT_MAX);
  }
}

/**
 * Deep-link defaults for the booking form: `?name=&email=&a1=&a2=…`, where `aN` is the N-th
 * question (repeat a key for several choices). Unknown keys and invalid choices are ignored;
 * long values are cut to the field limit. The form still validates everything.
 */
export function parsePrefill(
  params: URLSearchParams,
  questions: readonly PublicQuestion[],
): BookingPrefill {
  const prefill: BookingPrefill = { answers: {} };
  const name = params.get('name');
  const email = params.get('email');
  if (name) prefill.name = name.slice(0, NAME_MAX);
  if (email) prefill.email = email.slice(0, EMAIL_MAX);
  questions.forEach((question, index) => {
    const answer = answerFrom(question, params.getAll(`a${String(index + 1)}`));
    if (answer !== undefined) prefill.answers[question.id] = answer;
  });
  return prefill;
}
