import type { Interval } from '../intervals';

import { buildRuleChecks } from './stages/rules/build-checks';
import type { GlobalRulesContext, RuleViolation } from './stages/rules/types';

/**
 * The first rule a single candidate breaks, or null. Same predicates as `applyGlobalRules`, so
 * a slot the engine offered is accepted here unless the data changed in between.
 */
export function checkBookingRules(
  candidate: Interval,
  context: GlobalRulesContext,
): RuleViolation | null {
  const failed = buildRuleChecks(context).find((check) => !check.allows(candidate));
  return failed?.reason ?? null;
}
