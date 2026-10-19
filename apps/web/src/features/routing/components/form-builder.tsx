import { Plus, Trash2 } from 'lucide-react';
import * as React from 'react';

import type {
  FieldInUseDetails,
  RoutingField,
  RoutingFieldType,
  RoutingFormView,
} from '@scheduler/routing';
import { Badge, Button, Input, Label, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useSaveFields } from '../api.ts';
import { FIELD_TYPE_LABELS, FIELD_TYPES, fieldIdFor, isSelect, ruleName } from '../model.ts';

import { SortableList } from './sortable-list.tsx';

interface FieldEditorProps {
  field: RoutingField;
  onChange: (field: RoutingField) => void;
}

/** Label, type, required, and (selects) one option per line. */
function FieldEditor({ field, onChange }: FieldEditorProps) {
  const id = `field-${field.id}`;
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
      <div className="space-y-1">
        <Label htmlFor={`${id}-label`}>Question</Label>
        <Input
          id={`${id}-label`}
          value={field.label}
          onChange={(event) => {
            onChange({ ...field, label: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-type`}>Answer type</Label>
        <select
          id={`${id}-type`}
          className="h-10 w-full rounded-md border bg-background px-2 text-sm"
          value={field.type}
          onChange={(event) => {
            const type = event.target.value as RoutingFieldType;
            const { options: _options, ...rest } = field;
            onChange(
              isSelect(type) ? { ...rest, type, options: field.options ?? [] } : { ...rest, type },
            );
          }}
        >
          {FIELD_TYPES.map((type) => (
            <option key={type} value={type}>
              {FIELD_TYPE_LABELS[type]}
            </option>
          ))}
        </select>
      </div>
      {isSelect(field.type) && (
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`${id}-options`}>Options (one per line)</Label>
          <textarea
            id={`${id}-options`}
            className="min-h-24 w-full rounded-md border bg-background p-2 text-sm"
            value={(field.options ?? []).join('\n')}
            onChange={(event) => {
              onChange({ ...field, options: event.target.value.split('\n') });
            }}
          />
        </div>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={field.required}
          onChange={(event) => {
            onChange({ ...field, required: event.target.checked });
          }}
        />
        Required
      </label>
    </div>
  );
}

const cleaned = (fields: readonly RoutingField[]): RoutingField[] =>
  fields.map((field) =>
    field.options === undefined
      ? field
      : {
          ...field,
          options: field.options.map((option) => option.trim()).filter((option) => option !== ''),
        },
  );

function inUseMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== 'FIELD_IN_USE') return undefined;
  const details = error.details as FieldInUseDetails | undefined;
  const users = [
    ...(details?.rules ?? []).map((rule) => ruleName(rule.position)),
    ...(details?.fallback ? ['the fallback'] : []),
  ];
  return `This question is still used by ${users.join(', ')}. Change or delete those first.`;
}

/** Phase 13 M4: the questions the form asks, in order. Saves the whole list at once. */
export function FormBuilder({ form }: { form: RoutingFormView }) {
  const save = useSaveFields(form.id);
  const [fields, setFields] = React.useState<RoutingField[]>(form.fields);
  const dirty = JSON.stringify(fields) !== JSON.stringify(form.fields);

  const add = () => {
    const taken = new Set(fields.map((field) => field.id));
    const label = `Question ${String(fields.length + 1)}`;
    setFields([
      ...fields,
      { id: fieldIdFor(label, taken), label, type: 'SHORT_TEXT', required: false },
    ]);
  };
  const move = (from: number, to: number) => {
    setFields((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      if (moved !== undefined) next.splice(to, 0, moved);
      return next;
    });
  };

  const error = save.isError
    ? (inUseMessage(save.error) ?? formErrorMessage(save.error))
    : undefined;
  return (
    <div className="space-y-4">
      <FormAlert message={error} />
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">No questions yet: add the first one.</p>
      ) : (
        <SortableList
          label="Questions"
          items={fields.map((field) => ({ ...field, name: field.label || field.id }))}
          onMove={move}
          render={(field, index) => (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{FIELD_TYPE_LABELS[field.type]}</Badge>
                <span className="text-xs text-muted-foreground">id: {field.id}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  aria-label={`Delete ${field.label || field.id}`}
                  onClick={() => {
                    setFields(fields.filter((_candidate, other) => other !== index));
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <FieldEditor
                field={fields[index] ?? field}
                onChange={(next) => {
                  setFields(fields.map((candidate, other) => (other === index ? next : candidate)));
                }}
              />
            </div>
          )}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={add}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add question
        </Button>
        <Button
          type="button"
          disabled={!dirty || save.isPending}
          onClick={() => {
            save.mutate(cleaned(fields), {
              onSuccess: (saved) => {
                setFields(saved.fields);
                toast.success('Questions saved');
              },
            });
          }}
        >
          {save.isPending ? 'Saving…' : 'Save questions'}
        </Button>
      </div>
    </div>
  );
}
