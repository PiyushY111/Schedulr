import { toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useCreateRule, useDeleteRule, useToggleRule, useUpdateRule } from '../api/rules.ts';
import type { GlobalRule, GlobalRuleView } from '../schemas/index.ts';

import { RULE_TEXT } from './rule-meta.ts';
import { serverIssues } from './server-errors.ts';

interface RuleCardOptions {
  /** The stored rule; undefined until the first save. */
  rule: GlobalRuleView | undefined;
  /** Puts a server message on a form field (`config.limit`). */
  setFieldError: (path: string, message: string) => void;
  /** Runs after a successful first save (a new focus block leaves draft mode). */
  onCreated?: (rule: GlobalRuleView) => void;
}

/** Strips what the API should not store (an empty focus label). */
function payloadOf(value: GlobalRule): GlobalRule {
  if (value.type !== 'FOCUS_BLOCK' || value.config.label?.trim()) return value;
  const { label: _label, ...config } = value.config;
  return { type: value.type, config };
}

/**
 * Save, switch on/off and delete for one rule card. Field problems go onto the form; anything
 * else is the card's alert.
 */
export function useRuleCard({ rule, setFieldError, onCreated }: RuleCardOptions) {
  const create = useCreateRule();
  const update = useUpdateRule();
  const toggle = useToggleRule();
  const remove = useDeleteRule();
  const saving = rule === undefined ? create : update;

  /** A 400's issues go onto their fields; the rest shows in the card's alert. */
  const onError = (error: unknown) => {
    for (const issue of serverIssues(error)) setFieldError(issue.path, issue.message);
  };

  const save = (value: GlobalRule) => {
    const payload = payloadOf(value);
    const title = RULE_TEXT[value.type].title;
    if (rule === undefined) {
      create.mutate(
        { ...payload, active: true },
        {
          onSuccess: (created) => {
            toast.success(`${title} is on`);
            onCreated?.(created);
          },
          onError,
        },
      );
      return;
    }
    update.mutate(
      { id: rule.id, patch: { config: payload.config } },
      {
        onSuccess: () => {
          toast.success(`${title} saved`);
        },
        onError,
      },
    );
  };

  const setActive = (active: boolean, current: () => GlobalRule | undefined) => {
    if (rule !== undefined) {
      toggle.mutate(
        { id: rule.id, active },
        {
          onError: (error) => {
            toast.error(`Could not turn ${active ? 'on' : 'off'}: ${formErrorMessage(error)}`);
          },
        },
      );
      return;
    }
    // Not stored yet: switching on saves the form as it is (when it is valid).
    const value = current();
    if (active && value !== undefined) save(value);
  };

  const deleteRule = () => {
    if (rule === undefined) return;
    remove.mutate(rule.id, {
      onSuccess: () => {
        toast.success(`${RULE_TEXT[rule.type].title} removed`);
      },
      onError: (error) => {
        toast.error(formErrorMessage(error));
      },
    });
  };

  const error = saving.error;
  // A 409 says "You already have this rule; edit it instead" (formErrorMessage keeps it).
  const alert = error === null || onFieldsOnly(error) ? undefined : formErrorMessage(error);

  return {
    save,
    setActive,
    deleteRule,
    saving: saving.isPending,
    toggling: toggle.isPending,
    deleting: remove.isPending,
    alert,
  };
}

/** Whether a 400's issues are all field-shaped (they were put on fields when it arrived). */
function onFieldsOnly(error: unknown): boolean {
  const issues = serverIssues(error);
  return issues.length > 0 && issues.every((issue) => issue.path.startsWith('config.'));
}
