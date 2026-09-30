import { Plus, Trash2 } from 'lucide-react';
import * as React from 'react';

import { overrideBulkSchema } from '@scheduler/shared';
import type { OverrideBulk, OverrideView } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { DEFAULT_RANGE, nextRange } from '../lib/rules-form.ts';
import type { Range, TimeFormat } from '../lib/rules-form.ts';

import { TimeSelect } from './time-select.tsx';

interface OverrideDialogProps {
  dates: string[];
  /** The existing override when editing a single date. */
  existing: OverrideView | undefined;
  format: TimeFormat;
  describe: (date: string) => string;
  saving: boolean;
  error: string | undefined;
  onSave: (value: OverrideBulk) => void;
  onRemove: (() => void) | undefined;
  onClose: () => void;
}

/** Open while `dates` is not empty: unavailable all day, or custom hours, for every date. */
export function OverrideDialog({
  dates,
  existing,
  format,
  describe,
  saving,
  error,
  onSave,
  onRemove,
  onClose,
}: OverrideDialogProps) {
  const [unavailable, setUnavailable] = React.useState(existing?.unavailable ?? true);
  const [ranges, setRanges] = React.useState<Range[]>(
    existing !== undefined && existing.ranges.length > 0 ? existing.ranges : [DEFAULT_RANGE],
  );
  const value = { dates, unavailable, ranges: unavailable ? [] : ranges };
  const result = overrideBulkSchema.safeParse(value);
  const issue = result.success ? undefined : result.error.issues[0]?.message;
  const next = nextRange(ranges);
  const title = dates.length === 1 ? describe(dates[0] ?? '') : `${String(dates.length)} dates`;

  return (
    <Dialog
      open={dates.length > 0}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? 'Edit override' : 'Set hours'}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (result.success) onSave(result.data);
          }}
        >
          <FormAlert message={error} />
          <fieldset className="space-y-2">
            <legend className="sr-only">Availability on these dates</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="override-kind"
                checked={unavailable}
                onChange={() => {
                  setUnavailable(true);
                }}
              />
              Unavailable all day
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="override-kind"
                checked={!unavailable}
                onChange={() => {
                  setUnavailable(false);
                }}
              />
              Custom hours
            </label>
          </fieldset>
          {!unavailable && (
            <div className="space-y-2">
              {ranges.map((range, index) => {
                const n = String(index + 1);
                return (
                  <div key={index} className="flex flex-wrap items-center gap-2">
                    <TimeSelect
                      label={`Range ${n} start`}
                      value={range.startMinute}
                      format={format}
                      onChange={(startMinute) => {
                        setRanges(
                          ranges.map((current, i) =>
                            i === index ? { ...current, startMinute } : current,
                          ),
                        );
                      }}
                    />
                    <span aria-hidden="true">–</span>
                    <TimeSelect
                      label={`Range ${n} end`}
                      value={range.endMinute}
                      format={format}
                      onChange={(endMinute) => {
                        setRanges(
                          ranges.map((current, i) =>
                            i === index ? { ...current, endMinute } : current,
                          ),
                        );
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove range ${n}`}
                      disabled={ranges.length === 1}
                      onClick={() => {
                        setRanges(ranges.filter((_range, i) => i !== index));
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={next === null}
                onClick={() => {
                  if (next) setRanges([...ranges, next]);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add hours
              </Button>
            </div>
          )}
          {issue && (
            <p role="alert" className="text-sm text-destructive">
              {issue}
            </p>
          )}
          <DialogFooter>
            {onRemove && (
              <Button type="button" variant="outline" className="sm:mr-auto" onClick={onRemove}>
                Remove override
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!result.success || saving}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
