import { useQuery } from '@tanstack/react-query';

import type { RoutingField, RoutingTarget } from '@scheduler/routing';
import { Input, Label } from '@scheduler/ui';

import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { questionsQuery } from '../../questions/api.ts';
import { TARGET_LABELS } from '../model.ts';

interface TargetPickerProps {
  /** Ids of this picker's inputs start with it (several pickers share a page). */
  idPrefix: string;
  target: RoutingTarget;
  fields: readonly RoutingField[];
  onChange: (target: RoutingTarget) => void;
}

const SELECT = 'h-10 w-full rounded-md border bg-background px-2 text-sm';

/** Prefill: each form question can fill the name, the email or one of the event's questions. */
function PrefillMapping({
  idPrefix,
  target,
  fields,
  onChange,
}: TargetPickerProps & { target: Extract<RoutingTarget, { type: 'event_type' }> }) {
  const questions = useQuery({
    ...questionsQuery(target.eventTypeId),
    enabled: target.eventTypeId !== '',
  });
  if (fields.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Prefill the booking form</legend>
      {fields.map((field) => (
        <div key={field.id} className="grid items-center gap-2 sm:grid-cols-2">
          <Label htmlFor={`${idPrefix}-prefill-${field.id}`}>{field.label}</Label>
          <select
            id={`${idPrefix}-prefill-${field.id}`}
            className={SELECT}
            value={target.prefill[field.id] ?? ''}
            onChange={(event) => {
              const { [field.id]: _old, ...rest } = target.prefill;
              const value = event.target.value;
              onChange({
                ...target,
                prefill: value === '' ? rest : { ...rest, [field.id]: value },
              });
            }}
          >
            <option value="">Don&apos;t prefill</option>
            <option value="name">Their name</option>
            <option value="email">Their email</option>
            {(questions.data ?? []).map((question) => (
              <option key={question.id} value={question.id}>
                Question: {question.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Answers the booking form would refuse (like an invalid email) are left blank.
      </p>
    </fieldset>
  );
}

/** Phase 13 M4: where a rule (or the fallback) sends people. */
export function TargetPicker({ idPrefix, target, fields, onChange }: TargetPickerProps) {
  const eventTypes = useQuery(eventTypesQueryOptions);
  // The list never holds hidden one-off events; the API re-checks ownership on save.
  const listed = eventTypes.data ?? [];

  const switchTo = (type: RoutingTarget['type']) => {
    if (type === target.type) return;
    if (type === 'event_type') onChange({ type, eventTypeId: listed[0]?.id ?? '', prefill: {} });
    else if (type === 'external_url') onChange({ type, url: 'https://', passUtm: false });
    else onChange({ type, text: '' });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-type`}>Send them to</Label>
        <select
          id={`${idPrefix}-type`}
          className={SELECT}
          value={target.type}
          onChange={(event) => {
            switchTo(event.target.value as RoutingTarget['type']);
          }}
        >
          {(Object.keys(TARGET_LABELS) as RoutingTarget['type'][]).map((type) => (
            <option key={type} value={type}>
              {TARGET_LABELS[type]}
            </option>
          ))}
        </select>
      </div>
      {target.type === 'event_type' && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-event`}>Event type</Label>
            <select
              id={`${idPrefix}-event`}
              className={SELECT}
              value={target.eventTypeId}
              onChange={(event) => {
                onChange({ ...target, eventTypeId: event.target.value, prefill: {} });
              }}
            >
              {listed.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                  {event.active ? '' : ' (off)'}
                </option>
              ))}
            </select>
          </div>
          <PrefillMapping idPrefix={idPrefix} target={target} fields={fields} onChange={onChange} />
        </>
      )}
      {target.type === 'external_url' && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-url`}>Website (https only)</Label>
            <Input
              id={`${idPrefix}-url`}
              type="url"
              inputMode="url"
              value={target.url}
              onChange={(event) => {
                onChange({ ...target, url: event.target.value });
              }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={target.passUtm}
              onChange={(event) => {
                onChange({ ...target, passUtm: event.target.checked });
              }}
            />
            Pass on the visitor&apos;s utm_* parameters (answers are never added)
          </label>
        </>
      )}
      {target.type === 'message' && (
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-message`}>Message</Label>
          <textarea
            id={`${idPrefix}-message`}
            className="min-h-24 w-full rounded-md border bg-background p-2 text-sm"
            maxLength={2000}
            value={target.text}
            onChange={(event) => {
              onChange({ ...target, text: event.target.value });
            }}
          />
          <p className="text-xs text-muted-foreground">
            Supports **bold**, *italic* and [links](https://…).
          </p>
        </div>
      )}
    </div>
  );
}
