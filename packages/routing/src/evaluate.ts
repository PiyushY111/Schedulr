import { normalise } from './operators';
import type { RoutingFieldType, RoutingOperator } from './operators';
import type {
  RoutingAnswers,
  RoutingCondition,
  RoutingField,
  RoutingForm,
  RoutingTarget,
} from './schema';

/** A normalised answer: text, a set of texts (multi select), or a number (null: empty). */
type Normalised = string | string[] | number | null;

export interface ConditionTrace {
  fieldId: string;
  operator: RoutingOperator;
  negate: boolean;
  /** The answer after D8 normalisation. */
  actual: Normalised;
  /** The condition's value after normalisation (null for `is_empty`). */
  expected: Normalised | number[];
  result: boolean;
}

export interface RuleTrace {
  ruleId: string;
  position: number;
  match: 'all' | 'any';
  matched: boolean;
  conditions: ConditionTrace[];
}

export interface Evaluation {
  matched: { ruleId: string } | 'fallback';
  target: RoutingTarget;
  /** Every rule tried, in order, up to and including the one that matched (the test panel). */
  trace: RuleTrace[];
}

const toText = (value: unknown): string =>
  typeof value === 'string'
    ? normalise(value)
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : '';

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/** A selection as a set of normalised options; a lone string counts as one. */
function toSet(value: unknown): string[] {
  const items = Array.isArray(value) ? (value as unknown[]) : [value];
  return [...new Set(items.map(toText).filter((item) => item !== ''))];
}

function normaliseAnswer(type: RoutingFieldType, value: unknown): Normalised {
  if (type === 'NUMBER') return toNumber(value);
  if (type === 'MULTI_SELECT') return toSet(value);
  return toText(value);
}

const isEmpty = (value: Normalised) =>
  value === null || value === '' || (Array.isArray(value) && value.length === 0);

function normaliseExpected(type: RoutingFieldType, value: RoutingCondition['value']) {
  if (value === undefined) return null;
  if (type === 'NUMBER') return value as number | number[];
  return Array.isArray(value)
    ? [...new Set((value as string[]).map(normalise))]
    : normalise(String(value));
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** One operator on a normalised answer (before `negate`). Total: odd shapes are simply false. */
function apply(
  operator: RoutingOperator,
  actual: Normalised,
  expected: Normalised | number[],
): boolean {
  if (operator === 'is_empty') return isEmpty(actual);
  if (operator === 'not_equals') return !apply('equals', actual, expected);
  if (isEmpty(actual) || expected === null) return false;
  if (operator === 'equals') {
    if (Array.isArray(actual))
      return Array.isArray(expected) && sameSet(actual, expected.map(String));
    return actual === expected;
  }
  if (operator === 'contains') {
    // The schema makes `contains` take one text value.
    const needle = String(expected);
    if (Array.isArray(actual)) return actual.includes(needle);
    return typeof actual === 'string' && actual.includes(needle);
  }
  // in_list
  return (
    Array.isArray(expected) && (expected as (string | number)[]).includes(actual as string | number)
  );
}

/** One condition against the answers, explained for the trace. */
function check(
  field: RoutingField | undefined,
  condition: RoutingCondition,
  answers: RoutingAnswers,
): ConditionTrace {
  // A field the schema guarantees exists; treated as an empty text if not (total).
  const type = field?.type ?? 'SHORT_TEXT';
  const actual = normaliseAnswer(type, answers[condition.fieldId]);
  const expected = normaliseExpected(type, condition.value);
  const raw = apply(condition.operator, actual, expected);
  return {
    fieldId: condition.fieldId,
    operator: condition.operator,
    negate: condition.negate,
    actual,
    expected,
    result: condition.negate ? !raw : raw,
  };
}

/**
 * Phase 13 M4: where a submission goes. Rules by `position`; within a rule every (`all`) or one
 * (`any`) condition must hold; the first matching rule wins, else the fallback. Pure and total:
 * for a form `routingFormSchema` accepted it never throws, whatever the answers hold.
 */
export function evaluate(form: RoutingForm, answers: RoutingAnswers): Evaluation {
  const fields = new Map(form.fields.map((field) => [field.id, field]));
  const trace: RuleTrace[] = [];
  const rules = [...form.rules].sort((a, b) => a.position - b.position);
  for (const rule of rules) {
    const conditions = rule.conditions.map((condition) =>
      check(fields.get(condition.fieldId), condition, answers),
    );
    const matched =
      rule.match === 'all'
        ? conditions.every((condition) => condition.result)
        : conditions.some((condition) => condition.result);
    trace.push({
      ruleId: rule.id,
      position: rule.position,
      match: rule.match,
      matched,
      conditions,
    });
    if (matched) return { matched: { ruleId: rule.id }, target: rule.target, trace };
  }
  return { matched: 'fallback', target: form.fallback, trace };
}
