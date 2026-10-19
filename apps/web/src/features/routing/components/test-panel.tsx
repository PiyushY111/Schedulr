import * as React from 'react';

import type { RoutingField, RoutingFormView, RoutingTestResult } from '@scheduler/routing';
import { Badge, Button, Input, Label } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useTestRouting } from '../api.ts';
import { OPERATOR_LABELS, ruleName, TARGET_LABELS } from '../model.ts';

const SELECT = 'h-10 w-full rounded-md border bg-background px-2 text-sm';

function AnswerInput({
  field,
  value,
  onChange,
}: {
  field: RoutingField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const id = `test-${field.id}`;
  if (field.type === 'SINGLE_SELECT') {
    return (
      <select
        id={id}
        className={SELECT}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">(no answer)</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'MULTI_SELECT') {
    const chosen = new Set(Array.isArray(value) ? value.map(String) : []);
    return (
      <fieldset id={id} className="flex flex-wrap gap-3" aria-label={field.label}>
        {(field.options ?? []).map((option) => (
          <label key={option} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={chosen.has(option)}
              onChange={() => {
                const next = new Set(chosen);
                if (next.has(option)) next.delete(option);
                else next.add(option);
                onChange([...next]);
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <Input
      id={id}
      type={field.type === 'NUMBER' ? 'number' : 'text'}
      value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

/** A normalised answer or expected value, for the trace table. */
function show(value: string | number | readonly (string | number)[] | null): string {
  if (value === null || value === '') return '(empty)';
  if (Array.isArray(value)) return value.length === 0 ? '(none)' : value.join(', ');
  return String(value);
}

/** The evaluation trace: every rule tried and each condition's result. */
function Trace({ form, result }: { form: RoutingFormView; result: RoutingTestResult }) {
  const position = (ruleId: string) => form.rules.findIndex((rule) => rule.id === ruleId);
  const matched =
    result.matched === 'fallback' ? 'Fallback' : ruleName(position(result.matched.ruleId));
  return (
    <section aria-labelledby="test-result" className="space-y-3">
      <h3 id="test-result" className="text-base font-semibold">
        Result: {matched} → {TARGET_LABELS[result.target.type]}
      </h3>
      {result.trace.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rules yet: everyone gets the fallback.</p>
      ) : (
        <ol className="space-y-3">
          {result.trace.map((step) => (
            <li key={step.ruleId} className="rounded-lg border p-3 text-sm">
              <p className="mb-2 flex items-center gap-2 font-medium">
                {ruleName(position(step.ruleId))} ({step.match})
                <Badge variant={step.matched ? 'success' : 'outline'}>
                  {step.matched ? 'Matched' : 'No match'}
                </Badge>
              </p>
              <table className="w-full text-left">
                <caption className="sr-only">
                  Conditions of {ruleName(position(step.ruleId))}
                </caption>
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col">Question</th>
                    <th scope="col">Check</th>
                    <th scope="col">Answer</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {step.conditions.map((condition, index) => (
                    <tr key={index}>
                      <td>
                        {form.fields.find((field) => field.id === condition.fieldId)?.label ??
                          condition.fieldId}
                      </td>
                      <td>
                        {condition.negate ? 'not ' : ''}
                        {OPERATOR_LABELS[condition.operator]}{' '}
                        {condition.operator === 'is_empty' ? '' : show(condition.expected)}
                      </td>
                      <td>{show(condition.actual)}</td>
                      <td>{condition.result ? 'true' : 'false'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Phase 13 M4: try answers against the saved rules; nothing is stored. */
export function TestPanel({ form }: { form: RoutingFormView }) {
  const test = useTestRouting(form.id);
  const [answers, setAnswers] = React.useState<Record<string, unknown>>({});
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {form.fields.map((field) => (
          <div key={field.id} className="space-y-1">
            <Label htmlFor={`test-${field.id}`}>{field.label}</Label>
            <AnswerInput
              field={field}
              value={answers[field.id]}
              onChange={(value) => {
                setAnswers({ ...answers, [field.id]: value });
              }}
            />
          </div>
        ))}
      </div>
      <Button
        type="button"
        disabled={test.isPending}
        onClick={() => {
          test.mutate(answers);
        }}
      >
        {test.isPending ? 'Testing…' : 'Test these answers'}
      </Button>
      <FormAlert message={test.isError ? formErrorMessage(test.error) : undefined} />
      {test.data !== undefined && <Trace form={form} result={test.data} />}
    </div>
  );
}
