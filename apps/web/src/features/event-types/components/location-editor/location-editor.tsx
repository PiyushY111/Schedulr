import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';

import { LOCATION_KINDS, resolveLocation } from '@scheduler/shared';
import type { LocationKind } from '@scheduler/shared';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@scheduler/ui';

import { FieldMessage } from '../../editor/fields/field-message.tsx';

import { LOCATION_LABELS } from './labels.ts';
import type { EditableLocation } from './labels.ts';
import { LocationFields } from './location-fields.tsx';

const REPEATABLE = new Set<LocationKind>(['in_person', 'custom_link']);
const MAX_LOCATIONS = 5;

const blank = (kind: LocationKind): EditableLocation => {
  switch (kind) {
    case 'in_person':
      return { kind, address: '' };
    case 'phone_invitee_calls':
      return { kind, phoneNumber: '' };
    case 'custom_link':
      return { kind, url: '' };
    default:
      return { kind };
  }
};

interface LocationEditorProps {
  value: EditableLocation[];
  onChange: (value: EditableLocation[]) => void;
  /** `locations` errors: the list's own message, or per `index.field`. */
  errorOf: (path: string) => string | undefined;
  /** An ACTIVE Google connection holds the destination calendar. */
  meetReady: boolean;
}

const move = <T,>(items: readonly T[], from: number, to: number): T[] => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

/** Where the meeting happens: an ordered list the invitee picks from (Phase 6). */
export function LocationEditor({ value, onChange, errorOf, meetReady }: LocationEditorProps) {
  const used = new Set(value.map((location) => location.kind));
  const listError = errorOf('');
  const unavailable = (kind: LocationKind) =>
    value.length >= MAX_LOCATIONS ||
    (used.has(kind) && !REPEATABLE.has(kind)) ||
    (kind === 'google_meet' && !meetReady);

  return (
    <fieldset
      id="field-locations"
      tabIndex={-1}
      aria-describedby={listError ? 'field-locations-error' : undefined}
      className="space-y-3"
    >
      <legend className="text-sm font-medium">Locations</legend>
      {value.length === 0 && (
        <p className="text-sm text-muted-foreground">No location: details will be shared by you.</p>
      )}
      <ol className="space-y-3">
        {value.map((location, index) => {
          const label = LOCATION_LABELS[location.kind];
          const preview = resolveLocation(location, {}, 'invitee').text;
          return (
            <li
              key={`${location.kind}-${String(index)}`}
              className="space-y-3 rounded-md border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{label}</p>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${label} up`}
                    disabled={index === 0}
                    onClick={() => {
                      onChange(move(value, index, index - 1));
                    }}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${label} down`}
                    disabled={index === value.length - 1}
                    onClick={() => {
                      onChange(move(value, index, index + 1));
                    }}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${label}`}
                    onClick={() => {
                      onChange(value.filter((_item, i) => i !== index));
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <LocationFields
                index={index}
                location={location}
                errorOf={(field) => errorOf(`${String(index)}.${field}`)}
                onChange={(next) => {
                  onChange(value.map((item, i) => (i === index ? next : item)));
                }}
              />
              {preview && <p className="text-xs text-muted-foreground">{preview}</p>}
              <FieldMessage
                id={`field-locations-${String(index)}-kind`}
                error={errorOf(`${String(index)}.kind`)}
              />
            </li>
          );
        })}
      </ol>
      <FieldMessage id="field-locations" error={listError} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={value.length >= MAX_LOCATIONS}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add location
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {LOCATION_KINDS.map((kind) => (
            <DropdownMenuItem
              key={kind}
              disabled={unavailable(kind)}
              onSelect={() => {
                onChange([...value, blank(kind)]);
              }}
            >
              {LOCATION_LABELS[kind]}
              {kind === 'google_meet' && !meetReady && (
                <span className="ml-2 text-xs text-muted-foreground">
                  Connect Google Calendar first
                </span>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {!meetReady && (
        <p className="text-xs text-muted-foreground">
          Google Meet needs a connected calendar:{' '}
          <Link to="/app/integrations" className="underline">
            Integrations
          </Link>
          .
        </p>
      )}
    </fieldset>
  );
}
