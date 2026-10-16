import type { Slot } from '../types';

import { buildRuleChecks } from './rules/build-checks';
import type { GlobalRulesContext } from './rules/types';

/**
 * Final stage (Phase 9 M5): owner-wide rules, vacations and the pause switch. Pure; the
 * booking transaction re-checks the same predicates through `checkBookingRules`.
 */
export function applyGlobalRules(slots: readonly Slot[], context: GlobalRulesContext): Slot[] {
  if (context.pausedAt !== null) return [];
  const checks = buildRuleChecks(context);
  return slots.filter((slot) => checks.every((check) => check.allows(slot)));
}
