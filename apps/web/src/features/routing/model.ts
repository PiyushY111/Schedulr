import { OPERATORS_BY_FIELD_TYPE, ROUTING_FIELD_TYPES } from '@scheduler/routing';
import type {
  RoutingCondition,
  RoutingField,
  RoutingFieldType,
  RoutingOperator,
  RoutingTarget,
} from '@scheduler/routing';

export const FIELD_TYPE_LABELS: Record<RoutingFieldType, string> = {
  SHORT_TEXT: 'Short text',
  LONG_TEXT: 'Long text',
  EMAIL: 'Email',
  PHONE: 'Phone',
  SINGLE_SELECT: 'Single select',
  MULTI_SELECT: 'Multi select',
  NUMBER: 'Number',
};
export const FIELD_TYPES = ROUTING_FIELD_TYPES;

export const OPERATOR_LABELS: Record<RoutingOperator, string> = {
  equals: 'is',
  not_equals: 'is not',
  contains: 'contains',
  in_list: 'is one of',
  is_empty: 'is empty',
};

export const operatorsFor = (type: RoutingFieldType) => OPERATORS_BY_FIELD_TYPE[type];
export const isSelect = (type: RoutingFieldType) =>
  type === 'SINGLE_SELECT' || type === 'MULTI_SELECT';

/** A stable id from the label (kept on rename), unique among `taken`. */
export function fieldIdFor(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'field';
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${String(n)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The kind of input a condition's value needs (null: none). */
export function valueInputOf(
  type: RoutingFieldType,
  operator: RoutingOperator,
): 'text' | 'list' | 'number' | 'numbers' | 'option' | 'options' | null {
  if (operator === 'is_empty') return null;
  if (type === 'NUMBER') return operator === 'in_list' ? 'numbers' : 'number';
  if (type === 'MULTI_SELECT') return operator === 'equals' ? 'options' : 'option';
  if (type === 'SINGLE_SELECT') return operator === 'in_list' ? 'options' : 'option';
  return operator === 'in_list' ? 'list' : 'text';
}

/** A fresh condition for a field: its first operator and an empty value. */
export function conditionFor(field: RoutingField): RoutingCondition {
  const operator = operatorsFor(field.type)[0] ?? 'is_empty';
  const kind = valueInputOf(field.type, operator);
  const value = kind === 'option' ? (field.options?.[0] ?? '') : kind === 'options' ? [] : '';
  return { fieldId: field.id, operator, negate: false, ...(kind === null ? {} : { value }) };
}

/** "Rule 2", or "Fallback". */
export const ruleName = (position: number | null) =>
  position === null ? 'Fallback' : `Rule ${String(position + 1)}`;

export const DEFAULT_TARGET: RoutingTarget = {
  type: 'message',
  text: 'Thanks! We will be in touch soon.',
};

export const TARGET_LABELS: Record<RoutingTarget['type'], string> = {
  event_type: 'Book an event',
  external_url: 'Go to a website',
  message: 'Show a message',
};
