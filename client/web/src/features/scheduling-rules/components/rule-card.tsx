import { Trash2 } from 'lucide-react';
import type * as React from 'react';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Switch,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';

interface RuleCardProps {
  /** Unique per card: ties the switch and form to the title. */
  id: string;
  title: string;
  description: string;
  /** Stored and on. A rule not saved yet is off. */
  active: boolean;
  onActiveChange: (active: boolean) => void;
  toggling: boolean;
  alert: string | undefined;
  onSubmit: NonNullable<React.ComponentProps<'form'>['onSubmit']>;
  saving: boolean;
  /** "Turn on" for a rule not saved yet, else "Save". */
  submitLabel: string;
  onDelete?: (() => void) | undefined;
  deleting?: boolean;
  preview: React.ReactNode;
  children: React.ReactNode;
}

/** One rule: title, on/off switch, inline form, preview and actions. */
export function RuleCard({
  id,
  title,
  description,
  active,
  onActiveChange,
  toggling,
  alert,
  onSubmit,
  saving,
  submitLabel,
  onDelete,
  deleting = false,
  preview,
  children,
}: RuleCardProps) {
  const titleId = `${id}-title`;
  return (
    <Card aria-labelledby={titleId} role="region">
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1">
          <CardTitle id={titleId} className="text-base">
            {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <Switch
          checked={active}
          disabled={toggling || saving}
          aria-label={title}
          onCheckedChange={onActiveChange}
        />
      </CardHeader>
      <CardContent>
        <form noValidate aria-labelledby={titleId} className="space-y-4" onSubmit={onSubmit}>
          <FormAlert message={alert} />
          {children}
          {preview}
          <div className="flex flex-wrap justify-end gap-2">
            {onDelete && (
              <Button
                type="button"
                variant="outline"
                className="sm:mr-auto"
                disabled={deleting}
                onClick={onDelete}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </Button>
            )}
            <Button type="submit" disabled={saving}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
