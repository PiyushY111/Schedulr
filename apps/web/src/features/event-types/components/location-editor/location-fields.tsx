import { Input, Label } from '@scheduler/ui';

import { describedBy } from '../../editor/fields/described-by.ts';
import { FieldMessage } from '../../editor/fields/field-message.tsx';

import type { EditableLocation } from './labels.ts';

interface LocationFieldsProps {
  index: number;
  location: EditableLocation;
  errorOf: (field: string) => string | undefined;
  onChange: (location: EditableLocation) => void;
}

interface FieldSpec {
  field: string;
  label: string;
  placeholder?: string;
  type?: string;
}

const FIELDS: Record<EditableLocation['kind'], FieldSpec[]> = {
  in_person: [
    { field: 'address', label: 'Address' },
    { field: 'notes', label: 'Notes' },
  ],
  phone_host_calls: [],
  phone_invitee_calls: [
    {
      field: 'phoneNumber',
      label: 'Your phone number',
      placeholder: '+44 20 7946 0958',
      type: 'tel',
    },
  ],
  custom_link: [
    { field: 'url', label: 'Meeting link', placeholder: 'https://', type: 'url' },
    { field: 'label', label: 'Link text' },
  ],
  google_meet: [],
  ask_invitee: [{ field: 'prompt', label: 'Question for the invitee' }],
};

/** The inputs one location kind needs; ids match the editor's focus-the-first-error lookup. */
export function LocationFields({ index, location, errorOf, onChange }: LocationFieldsProps) {
  const fields = FIELDS[location.kind];
  if (fields.length === 0) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map(({ field, label, placeholder, type }) => {
        const id = `field-locations-${String(index)}-${field}`;
        const error = errorOf(field);
        const value = (location as Record<string, unknown>)[field];
        return (
          <div key={field} className="space-y-1.5">
            <Label htmlFor={id}>{label}</Label>
            <Input
              id={id}
              type={type ?? 'text'}
              placeholder={placeholder}
              value={typeof value === 'string' ? value : ''}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy(id, error)}
              onChange={(event) => {
                const next = event.target.value;
                const { [field]: _old, ...rest } = location as Record<string, unknown>;
                // An emptied optional field is left out rather than sent as "".
                onChange(
                  (next === '' && field !== 'address' && field !== 'url' && field !== 'phoneNumber'
                    ? rest
                    : { ...rest, [field]: next }) as EditableLocation,
                );
              }}
            />
            <FieldMessage id={id} error={error} />
          </div>
        );
      })}
    </div>
  );
}
