/** Phase 13 M4: what a routing form can ask. Same names as booking questions (prefill maps 1:1). */
export const ROUTING_FIELD_TYPES = [
  'SHORT_TEXT',
  'LONG_TEXT',
  'EMAIL',
  'PHONE',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'NUMBER',
] as const;
export type RoutingFieldType = (typeof ROUTING_FIELD_TYPES)[number];

/** `is_not_empty` is `is_empty` with `negate` (every operator can be negated). */
export const ROUTING_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'in_list',
  'is_empty',
] as const;
export type RoutingOperator = (typeof ROUTING_OPERATORS)[number];

const TEXT: readonly RoutingOperator[] = [
  'equals',
  'not_equals',
  'contains',
  'in_list',
  'is_empty',
];

/**
 * The operators each field type allows (enforced by the form schema). Multi select: `contains` =
 * the selection includes the value, `equals` = exactly that set.
 */
export const OPERATORS_BY_FIELD_TYPE: Readonly<
  Record<RoutingFieldType, readonly RoutingOperator[]>
> = {
  SHORT_TEXT: TEXT,
  LONG_TEXT: TEXT,
  EMAIL: TEXT,
  PHONE: TEXT,
  SINGLE_SELECT: ['equals', 'not_equals', 'in_list', 'is_empty'],
  MULTI_SELECT: ['equals', 'contains', 'is_empty'],
  NUMBER: ['equals', 'not_equals', 'in_list', 'is_empty'],
};

export const isOperatorAllowed = (type: RoutingFieldType, operator: RoutingOperator): boolean =>
  OPERATORS_BY_FIELD_TYPE[type].includes(operator);

/** D8: answers and values compare trimmed and case-insensitively. */
export const normalise = (value: string): string => value.trim().toLowerCase();

/** The shape a condition's value takes for this field type and operator (null: no value). */
export function valueKind(
  type: RoutingFieldType,
  operator: RoutingOperator,
): 'text' | 'texts' | 'number' | 'numbers' | null {
  if (operator === 'is_empty') return null;
  if (type === 'NUMBER') return operator === 'in_list' ? 'numbers' : 'number';
  if (type === 'MULTI_SELECT') return operator === 'equals' ? 'texts' : 'text';
  return operator === 'in_list' ? 'texts' : 'text';
}
