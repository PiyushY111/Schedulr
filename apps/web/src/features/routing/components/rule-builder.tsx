import { Pencil, Plus, Trash2, X } from 'lucide-react';
import * as React from 'react';

import type {
  RoutingCondition,
  RoutingField,
  RoutingFormView,
  RoutingOperator,
  RoutingRuleView,
  RoutingTarget,
} from '@scheduler/routing';
import { Button, Input, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useAddRule, useDeleteRule, usePatchRule, useReorderRules } from '../api.ts';
import {
  conditionFor,
  DEFAULT_TARGET,
  OPERATOR_LABELS,
  operatorsFor,
  ruleName,
  TARGET_LABELS,
  valueInputOf,
} from '../model.ts';

import { SortableList } from './sortable-list.tsx';
import { TargetPicker } from './target-picker.tsx';

const SELECT = 'h-10 rounded-md border bg-background px-2 text-sm';

interface Draft {
  match: 'all' | 'any';
  conditions: RoutingCondition[];
  target: RoutingTarget;
}

/** A comma-separated list, kept as typed until it parses (so typing "a, " is not eaten). */
function ListInput({
  id,
  label,
  numbers,
  value,
  onChange,
}: {
  id: string;
  label: string;
  numbers: boolean;
  value: unknown;
  onChange: (value: string[] | number[]) => void;
}) {
  const [raw, setRaw] = React.useState(() => (Array.isArray(value) ? value.join(', ') : ''));
  return (
    <Input
      id={id}
      aria-label={label}
      placeholder={numbers ? '10, 20, 50' : 'first, second'}
      value={raw}
      onChange={(event) => {
        setRaw(event.target.value);
        const items = event.target.value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== '');
        onChange(numbers ? items.map(Number).filter(Number.isFinite) : items);
      }}
    />
  );
}

function ValueInput({
  id,
  field,
  condition,
  onChange,
}: {
  id: string;
  field: RoutingField;
  condition: RoutingCondition;
  onChange: (value: RoutingCondition['value']) => void;
}) {
  const kind = valueInputOf(field.type, condition.operator);
  const label = `Value for ${field.label}`;
  if (kind === null) return null;
  if (kind === 'text' || kind === 'number') {
    return (
      <Input
        id={id}
        aria-label={label}
        type={kind === 'number' ? 'number' : 'text'}
        value={condition.value === undefined ? '' : String(condition.value)}
        onChange={(event) => {
          onChange(kind === 'number' ? Number(event.target.value) : event.target.value);
        }}
      />
    );
  }
  if (kind === 'list' || kind === 'numbers') {
    return (
      <ListInput
        key={`${field.id}-${condition.operator}`}
        id={id}
        label={label}
        numbers={kind === 'numbers'}
        value={condition.value}
        onChange={onChange}
      />
    );
  }
  const options = field.options ?? [];
  if (kind === 'option') {
    return (
      <select
        id={id}
        aria-label={label}
        className={SELECT}
        value={typeof condition.value === 'string' ? condition.value : ''}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  const chosen = new Set(Array.isArray(condition.value) ? condition.value.map(String) : []);
  return (
    <fieldset className="flex flex-wrap gap-3" aria-label={label}>
      {options.map((option) => (
        <label key={option} className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={chosen.has(option)}
            onChange={() => {
              const next = new Set(chosen);
              if (next.has(option)) next.delete(option);
              else next.add(option);
              onChange(options.filter((candidate) => next.has(candidate)));
            }}
          />
          {option}
        </label>
      ))}
    </fieldset>
  );
}

function ConditionRow({
  id,
  fields,
  condition,
  onChange,
  onRemove,
}: {
  id: string;
  fields: readonly RoutingField[];
  condition: RoutingCondition;
  onChange: (condition: RoutingCondition) => void;
  onRemove: (() => void) | null;
}) {
  const field = fields.find((candidate) => candidate.id === condition.fieldId) ?? fields[0];
  if (field === undefined) return null;
  return (
    <li className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Question"
        className={SELECT}
        value={field.id}
        onChange={(event) => {
          const next = fields.find((candidate) => candidate.id === event.target.value);
          if (next !== undefined) onChange(conditionFor(next));
        }}
      >
        {fields.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.label}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-sm">
        <input
          type="checkbox"
          checked={condition.negate}
          onChange={(event) => {
            onChange({ ...condition, negate: event.target.checked });
          }}
        />
        not
      </label>
      <select
        aria-label="Operator"
        className={SELECT}
        value={condition.operator}
        onChange={(event) => {
          const operator = event.target.value as RoutingOperator;
          const fresh = { ...conditionFor(field), operator, negate: condition.negate };
          const kind = valueInputOf(field.type, operator);
          const { value: _value, ...withoutValue } = fresh;
          onChange(
            kind === null
              ? withoutValue
              : {
                  ...withoutValue,
                  value:
                    kind === 'option'
                      ? (field.options?.[0] ?? '')
                      : kind === 'options' || kind === 'list' || kind === 'numbers'
                        ? []
                        : '',
                },
          );
        }}
      >
        {operatorsFor(field.type).map((operator) => (
          <option key={operator} value={operator}>
            {OPERATOR_LABELS[operator]}
          </option>
        ))}
      </select>
      <div className="min-w-40 flex-1">
        <ValueInput
          id={`${id}-value`}
          field={field}
          condition={condition}
          onChange={(value) => {
            onChange({ ...condition, value });
          }}
        />
      </div>
      {onRemove !== null && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Remove condition"
          onClick={onRemove}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </li>
  );
}

function RuleEditor({
  idPrefix,
  fields,
  initial,
  saving,
  error,
  onSave,
  onCancel,
}: {
  idPrefix: string;
  fields: readonly RoutingField[];
  initial: Draft;
  saving: boolean;
  error: unknown;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = React.useState<Draft>(initial);
  const first = fields[0];
  return (
    <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
      <FormAlert message={error === null ? undefined : formErrorMessage(error)} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>If</span>
        <select
          aria-label="Match"
          className={SELECT}
          value={draft.match}
          onChange={(event) => {
            setDraft({ ...draft, match: event.target.value as 'all' | 'any' });
          }}
        >
          <option value="all">all</option>
          <option value="any">any</option>
        </select>
        <span>of these are true:</span>
      </div>
      <ul className="space-y-2" aria-label="Conditions">
        {draft.conditions.map((condition, index) => (
          <ConditionRow
            key={index}
            id={`${idPrefix}-condition-${String(index)}`}
            fields={fields}
            condition={condition}
            onChange={(next) => {
              setDraft({
                ...draft,
                conditions: draft.conditions.map((candidate, other) =>
                  other === index ? next : candidate,
                ),
              });
            }}
            onRemove={
              draft.conditions.length === 1
                ? null
                : () => {
                    setDraft({
                      ...draft,
                      conditions: draft.conditions.filter((_candidate, other) => other !== index),
                    });
                  }
            }
          />
        ))}
      </ul>
      {first !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setDraft({ ...draft, conditions: [...draft.conditions, conditionFor(first)] });
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add condition
        </Button>
      )}
      <TargetPicker
        idPrefix={`${idPrefix}-target`}
        target={draft.target}
        fields={fields}
        onChange={(target) => {
          setDraft({ ...draft, target });
        }}
      />
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={saving}
          onClick={() => {
            onSave(draft);
          }}
        >
          {saving ? 'Saving…' : 'Save rule'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function summaryOf(rule: RoutingRuleView, fields: readonly RoutingField[]): string {
  const parts = rule.conditions.map((condition) => {
    const field = fields.find((candidate) => candidate.id === condition.fieldId);
    const value = Array.isArray(condition.value)
      ? condition.value.join(', ')
      : (condition.value ?? '');
    const operator = `${condition.negate ? 'not ' : ''}${OPERATOR_LABELS[condition.operator]}`;
    return `${field?.label ?? condition.fieldId} ${operator}${value === '' ? '' : ` ${String(value)}`}`;
  });
  return parts.join(rule.match === 'all' ? ' and ' : ' or ');
}

/** Phase 13 M4: rules in order (the first match wins), each with its conditions and target. */
export function RuleBuilder({ form }: { form: RoutingFormView }) {
  const add = useAddRule(form.id);
  const patch = usePatchRule(form.id);
  const remove = useDeleteRule(form.id);
  const reorder = useReorderRules(form.id);
  /** A rule id, `'new'` for the add form, or null. */
  const [editing, setEditing] = React.useState<string | null>(null);
  const first = form.fields[0];

  if (first === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        Add questions first: rules check their answers.
      </p>
    );
  }

  const move = (from: number, to: number) => {
    const ids = form.rules.map((rule) => rule.id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(to, 0, moved);
    reorder.mutate(ids, { onError: (error) => toast.error(formErrorMessage(error)) });
  };

  return (
    <div className="space-y-4">
      {form.rules.length > 0 && (
        <SortableList
          label="Rules"
          disabled={reorder.isPending || editing !== null}
          items={form.rules.map((rule, index) => ({ ...rule, name: ruleName(index) }))}
          onMove={move}
          render={(rule, index) =>
            editing === rule.id ? (
              <RuleEditor
                idPrefix={`rule-${rule.id}`}
                fields={form.fields}
                initial={rule}
                saving={patch.isPending}
                error={patch.error}
                onCancel={() => {
                  setEditing(null);
                }}
                onSave={(draft) => {
                  patch.mutate(
                    { ruleId: rule.id, rule: draft },
                    {
                      onSuccess: () => {
                        setEditing(null);
                        toast.success('Rule saved');
                      },
                    },
                  );
                }}
              />
            ) : (
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">{ruleName(index)}</p>
                  <p className="text-muted-foreground">If {summaryOf(rule, form.fields)}</p>
                  <p>→ {TARGET_LABELS[rule.target.type]}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${ruleName(index)}`}
                  onClick={() => {
                    patch.reset();
                    setEditing(rule.id);
                  }}
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete ${ruleName(index)}`}
                  disabled={remove.isPending}
                  onClick={() => {
                    remove.mutate(rule.id, {
                      onError: (error) => toast.error(formErrorMessage(error)),
                    });
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )
          }
        />
      )}
      {editing === 'new' ? (
        <RuleEditor
          idPrefix="rule-new"
          fields={form.fields}
          initial={{ match: 'all', conditions: [conditionFor(first)], target: DEFAULT_TARGET }}
          saving={add.isPending}
          error={add.error}
          onCancel={() => {
            setEditing(null);
          }}
          onSave={(draft) => {
            add.mutate(draft, {
              onSuccess: () => {
                setEditing(null);
                toast.success('Rule added');
              },
            });
          }}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={editing !== null}
          onClick={() => {
            add.reset();
            setEditing('new');
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add rule
        </Button>
      )}
      <p className="text-sm text-muted-foreground">
        Rules are checked from the top; the first match wins. Nobody matched? The fallback in
        Settings applies.
      </p>
    </div>
  );
}
