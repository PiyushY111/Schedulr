import type { OverrideView } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { timeLabel } from '../lib/rules-form.ts';
import type { TimeFormat } from '../lib/rules-form.ts';

interface OverrideListProps {
  overrides: OverrideView[];
  format: TimeFormat;
  describe: (date: string) => string;
  onEdit: (override: OverrideView) => void;
  onRemove: (override: OverrideView) => void;
}

export function OverrideList({ overrides, format, describe, onEdit, onRemove }: OverrideListProps) {
  if (overrides.length === 0) {
    return <p className="text-sm text-muted-foreground">No overrides in the next 90 days.</p>;
  }
  return (
    <ul aria-label="Upcoming overrides" className="divide-y rounded-md border">
      {overrides.map((override) => {
        const label = describe(override.date);
        const hours = override.unavailable
          ? 'Unavailable'
          : override.ranges
              .map(
                (range) =>
                  `${timeLabel(range.startMinute, format)}–${timeLabel(range.endMinute, format)}`,
              )
              .join(', ');
        return (
          <li
            key={override.id}
            className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
          >
            <div>
              <p className="font-medium">{label}</p>
              <p className="text-muted-foreground">{hours}</p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Edit ${label}`}
                onClick={() => {
                  onEdit(override);
                }}
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove override on ${label}`}
                onClick={() => {
                  onRemove(override);
                }}
              >
                Remove
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
