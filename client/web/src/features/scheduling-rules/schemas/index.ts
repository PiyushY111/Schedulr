import { z } from 'zod';

import { globalRuleConfigSchemas } from '@scheduler/shared';
import type { GlobalRuleType } from '@scheduler/shared';

/** The API's own schemas: forms validate exactly what the server will (Phase 9 M4). */
export {
  GLOBAL_RULE_TYPES,
  globalRuleConfigSchemas,
  globalRuleSchema,
  isSingletonRuleType,
  RULE_LIMITS,
} from '@scheduler/shared';
export type {
  GlobalRule,
  GlobalRuleConfig,
  GlobalRulePreview,
  GlobalRuleType,
  GlobalRuleView,
} from '@scheduler/shared';

/**
 * One variant of `globalRuleSchema` (`{ type, config }`), built from the very same config
 * schemas the API validates with; a form edits one rule type at a time.
 */
export const ruleSchemaFor = <T extends GlobalRuleType>(type: T) =>
  z.object({ type: z.literal(type), config: globalRuleConfigSchemas[type] });
