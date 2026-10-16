import { Lock, UserPlus } from 'lucide-react';
import * as React from 'react';

import { Button, Popover, PopoverAnchor, PopoverContent } from '@scheduler/ui';

import { formatSlotTime, MINUTE_MS, toIsoUtc } from '../../../lib/time.ts';
import { DURATIONS } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

interface EmptySlotPopoverProps {
  /** The clicked cell; null while closed. */
  cell: { start: number; anchor: HTMLElement } | null;
  format: DisplayFormat;
  dayLabel: string;
  onClose: () => void;
  onBlock: (start: number, minutes: number) => void;
  onBook: (start: number, minutes: number) => void;
  blocking: boolean;
}

/** "Block this time" or "Book someone", starting at the clicked cell, for 15, 30 or 60 minutes. */
export function EmptySlotPopover({
  cell,
  format,
  dayLabel,
  onClose,
  onBlock,
  onBook,
  blocking,
}: EmptySlotPopoverProps) {
  const [minutes, setMinutes] = React.useState<number>(30);
  // Radix measures the clicked element through a virtual ref.
  const anchor = React.useMemo(
    () => ({ current: cell?.anchor ?? null }) as React.RefObject<HTMLElement>,
    [cell],
  );
  if (cell === null) return null;

  const startLabel = formatSlotTime(
    toIsoUtc(cell.start),
    format.zone,
    format.hour12,
    format.locale,
  );
  const endLabel = formatSlotTime(
    toIsoUtc(cell.start + minutes * MINUTE_MS),
    format.zone,
    format.hour12,
    format.locale,
  );
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent className="w-72 space-y-3" aria-label={`${dayLabel}, ${startLabel}`}>
        <div>
          <p className="text-sm font-medium">{dayLabel}</p>
          <p className="text-sm text-muted-foreground">
            {startLabel} – {endLabel}
          </p>
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-muted-foreground">Length</legend>
          <div className="flex gap-1.5">
            {DURATIONS.map((option) => (
              <label
                key={option}
                className="flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
              >
                <input
                  type="radio"
                  name="slot-length"
                  className="sr-only"
                  checked={minutes === option}
                  onChange={() => {
                    setMinutes(option);
                  }}
                />
                {option} min
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <Button
            type="button"
            disabled={blocking}
            onClick={() => {
              onBlock(cell.start, minutes);
            }}
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            Block this time
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onBook(cell.start, minutes);
            }}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Book someone
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
