import * as React from 'react';

import type { Slot } from '@scheduler/shared';
import { Button, cn } from '@scheduler/ui';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

interface SlotListProps {
  heading: string;
  slots: readonly Slot[];
  zone: IanaZone;
  /** `Asia/Kolkata (GMT+05:30)`, shown once above the times. */
  zoneLabel: string;
  hour12: boolean;
  locale: string;
  selected: string | undefined;
  pending: boolean;
  onSelect: (start: string) => void;
  onConfirm: () => void;
}

/**
 * The day's times as buttons (↑/↓ move between them). Picking one reveals "Next" beside it: a
 * second step, so a stray click never holds a slot.
 */
export function SlotList({
  heading,
  slots,
  zone,
  zoneLabel,
  hour12,
  locale,
  selected,
  pending,
  onSelect,
  onConfirm,
}: SlotListProps) {
  const headingId = React.useId();

  const listRef = React.useRef<HTMLUListElement>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-slot]') ?? []),
    ];
    const index = buttons.indexOf(event.currentTarget);
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus();
  };

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-base font-semibold">
        {heading}
      </h2>
      <p className="text-xs text-muted-foreground">Times in {zoneLabel}</p>
      <ul
        ref={listRef}
        aria-label={`Times on ${heading}`}
        className="max-h-[28rem] space-y-2 overflow-y-auto pr-1"
      >
        {slots.map((slot) => {
          const label = formatSlotTime(slot.start, zone, hour12, locale);
          const isSelected = slot.start === selected;
          return (
            <li key={slot.start} className="flex gap-2">
              <button
                type="button"
                data-slot={slot.start}
                aria-pressed={isSelected}
                onKeyDown={onKeyDown}
                className={cn(
                  'h-11 flex-1 rounded-md border text-sm font-semibold transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isSelected
                    ? 'border-foreground bg-muted-foreground text-background'
                    : 'border-primary/40 text-primary hover:border-primary',
                )}
                onClick={() => {
                  onSelect(slot.start);
                }}
              >
                {label}
              </button>
              {isSelected && (
                <Button
                  type="button"
                  className="h-11 flex-1"
                  disabled={pending}
                  onClick={onConfirm}
                >
                  Next
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
