import type { TimeFormat } from '../../../availability/lib/rules-form.ts';
import type { GlobalRuleView } from '../../schemas/index.ts';

export interface RuleFormProps {
  /** The stored rule of this type; undefined until the first save. */
  rule: GlobalRuleView | undefined;
  locale: string;
  format: TimeFormat;
  /** ISO weekdays in the owner's week order. */
  weekdays: readonly number[];
}

/** The stored config as form values, or the type's default. */
export const configOf = <C>(rule: GlobalRuleView | undefined, fallback: C): C =>
  rule === undefined ? fallback : (rule.config as C);
