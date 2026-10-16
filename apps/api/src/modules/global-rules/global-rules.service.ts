import type { z } from 'zod';

import { globalRuleConfigSchemas } from '@scheduler/shared';
import type {
  GlobalRule,
  GlobalRuleCreate,
  GlobalRulePatch,
  GlobalRuleView,
} from '@scheduler/shared';

import { defined } from '../../lib/defined';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';
import type { RulePreview } from '../availability/service';

import { toRuleViews } from './global-rule.repository';
import type { GlobalRuleRepository } from './global-rule.repository';

export interface GlobalRuleServiceDeps {
  rules: GlobalRuleRepository;
  /** The availability service's preview: slots a rule would remove (M5 stage). */
  preview: (ownerId: string, rule: GlobalRule) => Promise<RulePreview>;
  /** Runs after every rule write: rules change every public slot of the owner. */
  onAvailabilityChange?: AvailabilityInvalidator;
}

const notFound = () => new NotFoundError('Rule not found');

/** A clash on the partial unique index: a second rule of a one-per-owner type. */
const alreadyExists = (type: string) =>
  new ConflictError('You already have this rule; edit it instead', { details: { type } });

/** A 400 shaped like the validate middleware's, with paths under `config`. */
const configError = (error: z.ZodError) =>
  new ValidationError('Invalid request', {
    details: {
      body: {
        formErrors: [],
        fieldErrors: { config: error.issues.map((issue) => issue.message) },
        issues: error.issues.map(({ path, message }) => ({ path: ['config', ...path], message })),
      },
    },
  });

function viewOf(row: Parameters<typeof toRuleViews>[0][number]): GlobalRuleView {
  const [view] = toRuleViews([row]);
  // Rows written by this service always parse; a failure here is a bug, not bad input.
  if (view === undefined) throw new Error(`Stored global rule ${row.id} does not parse`);
  return view;
}

/**
 * Owner-wide scheduling rules (Phase 9 M4). CRUD always works; enforcement in the slot engine
 * is gated by GLOBAL_RULES_ENABLED, so rules can be prepared before switching it on.
 */
export function createGlobalRuleService({
  rules,
  preview,
  onAvailabilityChange = noInvalidation,
}: GlobalRuleServiceDeps) {
  return {
    list: (ownerId: string): Promise<GlobalRuleView[]> => rules.views(ownerId),

    async create(ownerId: string, { type, config, ...placement }: GlobalRuleCreate) {
      let row;
      try {
        row = await rules.create(ownerId, { type, config, ...defined(placement) });
      } catch (error) {
        if (error instanceof ConflictError) throw alreadyExists(type);
        throw error;
      }
      await onAvailabilityChange(ownerId);
      return viewOf(row);
    },

    /** The type is immutable; `config` is validated against the stored rule's type. */
    async update(ownerId: string, id: string, patch: GlobalRulePatch): Promise<GlobalRuleView> {
      const current = await rules.find(ownerId, id);
      if (current === null) throw notFound();
      const { config, ...rest } = patch;
      let parsedConfig;
      if (config !== undefined) {
        const parsed = globalRuleConfigSchemas[current.type].safeParse(config);
        if (!parsed.success) throw configError(parsed.error);
        parsedConfig = parsed.data;
      }
      const updated = await rules.update(ownerId, id, defined({ ...rest, config: parsedConfig }));
      if (updated === null) throw notFound();
      await onAvailabilityChange(ownerId);
      return viewOf(updated);
    },

    async remove(ownerId: string, id: string): Promise<void> {
      if (!(await rules.remove(ownerId, id))) throw notFound();
      await onAvailabilityChange(ownerId);
    },

    preview: (ownerId: string, rule: GlobalRule): Promise<RulePreview> => preview(ownerId, rule),
  };
}

export type GlobalRuleService = ReturnType<typeof createGlobalRuleService>;
