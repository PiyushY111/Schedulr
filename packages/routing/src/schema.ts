import { z } from 'zod';

import {
  isOperatorAllowed,
  normalise,
  ROUTING_FIELD_TYPES,
  ROUTING_OPERATORS,
  valueKind,
} from './operators';
import type { RoutingFieldType } from './operators';

export const ROUTING_FIELDS_MAX = 30;
export const ROUTING_RULES_MAX = 50;
export const ROUTING_CONDITIONS_MAX = 20;
export const ROUTING_OPTIONS_MAX = 50;
export const ROUTING_LIST_MAX = 50;
export const ROUTING_MESSAGE_MAX = 2000;
export const ROUTING_URL_MAX = 2048;
const LABEL_MAX = 200;
const SHORT_TEXT_MAX = 300;
const LONG_TEXT_MAX = 5000;
const EMAIL_MAX = 254;
/** `+`, then 8–15 digits (E.164, as booking questions). */
const E164 = /^\+[1-9]\d{7,14}$/;

/** Stable ids chosen by the builder (letters, digits, `-`, `_`). */
export const routingFieldIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Use a short id');

const SELECTS = new Set<RoutingFieldType>(['SINGLE_SELECT', 'MULTI_SELECT']);

export const routingFieldSchema = z
  .strictObject({
    id: routingFieldIdSchema,
    label: z.string().trim().min(1, 'Add a label').max(LABEL_MAX),
    type: z.enum(ROUTING_FIELD_TYPES),
    required: z.boolean(),
    options: z
      .array(z.string().trim().min(1, 'Options cannot be blank').max(LABEL_MAX))
      .max(ROUTING_OPTIONS_MAX)
      .optional(),
  })
  .superRefine((field, ctx) => {
    const select = SELECTS.has(field.type);
    if (select && (field.options === undefined || field.options.length === 0)) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least one option' });
    }
    if (!select && field.options !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Only select fields have options',
      });
    }
    const options = (field.options ?? []).map(normalise);
    if (new Set(options).size !== options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Options must be unique' });
    }
  });
export type RoutingField = z.output<typeof routingFieldSchema>;

export const routingFieldsSchema = z
  .array(routingFieldSchema)
  .max(ROUTING_FIELDS_MAX)
  .superRefine((fields, ctx) => {
    const ids = fields.map((field) => field.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'Field ids must be unique' });
    }
  });

/**
 * https only, no credentials. Stored validated; answers are never put into it (D: no open
 * redirect leaking what people typed). `passUtm`: forward the form page's own `utm_*` params.
 */
const httpsUrl = z
  .string()
  .trim()
  .max(ROUTING_URL_MAX)
  .refine((value) => {
    if (!value.toLowerCase().startsWith('https://')) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.username === '' && url.password === '';
    } catch {
      return false;
    }
  }, 'Use an https:// address');

export const routingTargetSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('event_type'),
    eventTypeId: z.uuid(),
    /** Field id → what it fills on the booking form: the name, the email or a question id. */
    prefill: z
      .record(routingFieldIdSchema, z.union([z.literal('name'), z.literal('email'), z.uuid()]))
      .default({}),
  }),
  z.strictObject({
    type: z.literal('external_url'),
    url: httpsUrl,
    passUtm: z.boolean().default(false),
  }),
  z.strictObject({
    type: z.literal('message'),
    /** Plain text with a little markdown (rendered escaped by the web app). */
    text: z.string().trim().min(1, 'Add a message').max(ROUTING_MESSAGE_MAX),
  }),
]);
export type RoutingTarget = z.output<typeof routingTargetSchema>;

const conditionValue = z.union([
  z.string().max(LABEL_MAX),
  z.number(),
  z.array(z.string().max(LABEL_MAX)).max(ROUTING_LIST_MAX),
  z.array(z.number()).max(ROUTING_LIST_MAX),
]);

export const routingConditionSchema = z.strictObject({
  fieldId: routingFieldIdSchema,
  operator: z.enum(ROUTING_OPERATORS),
  value: conditionValue.optional(),
  negate: z.boolean().default(false),
});
export type RoutingCondition = z.output<typeof routingConditionSchema>;

export const routingRuleSchema = z.strictObject({
  id: z.string().min(1).max(64),
  position: z.int().min(0),
  match: z.enum(['all', 'any']),
  conditions: z
    .array(routingConditionSchema)
    .min(1, 'Add at least one condition')
    .max(ROUTING_CONDITIONS_MAX),
  target: routingTargetSchema,
});
export type RoutingRule = z.output<typeof routingRuleSchema>;

const isBlank = (value: unknown) =>
  value === undefined ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** Why a condition's value does not fit its field and operator, or null. */
function valueIssue(field: RoutingField, condition: RoutingCondition): string | null {
  const kind = valueKind(field.type, condition.operator);
  const { value } = condition;
  if (kind === null) return value === undefined ? null : 'is_empty takes no value';
  if (isBlank(value)) return 'Add a value';
  const list = Array.isArray(value) ? (value as unknown[]) : [value];
  if (kind === 'number' || kind === 'numbers') {
    const ok = (kind === 'numbers') === Array.isArray(value) && list.every(Number.isFinite);
    return ok ? null : 'Use a number';
  }
  if (
    (kind === 'texts') !== Array.isArray(value) ||
    !list.every((item) => typeof item === 'string')
  )
    return kind === 'texts' ? 'Use a list of values' : 'Use one value';
  if (list.some(isBlank)) return 'Add a value';
  if (SELECTS.has(field.type)) {
    const options = new Set((field.options ?? []).map(normalise));
    if (!list.every((item) => options.has(normalise(item))))
      return 'Choose one of the field options';
  }
  return null;
}

/**
 * A whole form as `evaluate()` takes it. Every condition names an existing field with an operator
 * that field type allows and a fitting value; every prefill mapping names an existing field; the
 * fallback target is required (no submission is ever left without a destination).
 */
export const routingFormSchema = z
  .strictObject({
    fields: routingFieldsSchema,
    rules: z.array(routingRuleSchema).max(ROUTING_RULES_MAX),
    fallback: routingTargetSchema,
  })
  .superRefine((form, ctx) => {
    const fields = new Map(form.fields.map((field) => [field.id, field]));
    const ids = form.rules.map((rule) => rule.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['rules'], message: 'Rule ids must be unique' });
    }
    const positions = form.rules.map((rule) => rule.position);
    if (new Set(positions).size !== positions.length) {
      ctx.addIssue({ code: 'custom', path: ['rules'], message: 'Rule positions must be unique' });
    }
    const checkTarget = (target: RoutingTarget, path: (string | number)[]) => {
      if (target.type !== 'event_type') return;
      for (const fieldId of Object.keys(target.prefill)) {
        if (!fields.has(fieldId)) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'prefill', fieldId],
            message: 'Unknown field',
          });
        }
      }
    };
    form.rules.forEach((rule, ruleIndex) => {
      rule.conditions.forEach((condition, index) => {
        const path = ['rules', ruleIndex, 'conditions', index];
        const field = fields.get(condition.fieldId);
        if (field === undefined) {
          ctx.addIssue({ code: 'custom', path: [...path, 'fieldId'], message: 'Unknown field' });
          return;
        }
        if (!isOperatorAllowed(field.type, condition.operator)) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, 'operator'],
            message: 'This operator does not work with this field type',
          });
          return;
        }
        const issue = valueIssue(field, condition);
        if (issue !== null)
          ctx.addIssue({ code: 'custom', path: [...path, 'value'], message: issue });
      });
      checkTarget(rule.target, ['rules', ruleIndex, 'target']);
    });
    checkTarget(form.fallback, ['fallback']);
  });
export type RoutingFormInput = z.input<typeof routingFormSchema>;
export type RoutingForm = z.output<typeof routingFormSchema>;

/** Answers by field id, as a visitor sent them (or as stored). Anything else is "empty". */
export type RoutingAnswers = Readonly<Record<string, unknown>>;

const blankToUndefined = (value: unknown) => (isBlank(value) || value === null ? undefined : value);

/** A select answer, matched case-insensitively and stored as the option's own spelling. */
const optionOf = (options: readonly string[]) =>
  z.string().transform((value, ctx) => {
    const option = options.find((candidate) => normalise(candidate) === normalise(value));
    if (option === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Choose one of the options' });
      return z.NEVER;
    }
    return option;
  });

function answerSchema(field: RoutingField): z.ZodType {
  const options = field.options ?? [];
  switch (field.type) {
    case 'SHORT_TEXT':
      return z.string().trim().min(1, 'This question is required').max(SHORT_TEXT_MAX);
    case 'LONG_TEXT':
      return z.string().trim().min(1, 'This question is required').max(LONG_TEXT_MAX);
    case 'EMAIL':
      return z
        .string()
        .trim()
        .toLowerCase()
        .max(EMAIL_MAX)
        .pipe(z.email('Enter a valid email address'));
    case 'PHONE':
      return z
        .string()
        .transform((value) => value.replace(/[\s()-]/g, ''))
        .pipe(z.string().regex(E164, 'Use an international number, like +44 20 7946 0958'));
    case 'SINGLE_SELECT':
      return optionOf(options);
    case 'MULTI_SELECT':
      return z
        .array(optionOf(options))
        .min(1, 'Choose at least one option')
        .refine(
          (values) => new Set(values).size === values.length,
          'Each option can be chosen once',
        );
    case 'NUMBER':
      return z.coerce.number('Enter a number').refine(Number.isFinite, 'Enter a number');
  }
}

/** The public submit's answers: required ones present and valid, optional blanks dropped. */
export function answersSchemaFor(fields: readonly RoutingField[]) {
  return z.strictObject(
    Object.fromEntries(
      fields.map((field) => {
        const answer = answerSchema(field);
        return [
          field.id,
          z.preprocess(blankToUndefined, field.required ? answer : answer.optional()),
        ];
      }),
    ),
  );
}
