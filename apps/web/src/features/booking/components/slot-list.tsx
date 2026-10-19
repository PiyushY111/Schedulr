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
  /** Phase 12: shown under the chosen time (who already joined a group session). */
  selectedDetail?: ((start: string) => React.ReactNode) | undefined;
}

/** Phase 12: a group time says how many seats are left; one-on-one times say nothing. */
const seatsText = (seatsLeft: number | undefined) =>
  seatsLeft === undefined
    ? null
    : seatsLeft === 1
      ? '1 seat left'
      : `${String(seatsLeft)} seats left`;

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
  selectedDetail,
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
      <div>
        <h2 id={headingId} className="text-base font-bold">
          {heading}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Times in {zoneLabel}</p>
      </div>
      <ul
        ref={listRef}
        aria-label={`Times on ${heading}`}
        className="-mx-1 space-y-2 px-1 py-1 lg:max-h-[28rem] lg:overflow-y-auto"
      >
        {slots.map((slot) => {
          const label = formatSlotTime(slot.start, zone, hour12, locale);
          const seats = seatsText(slot.seatsLeft);
          const isSelected = slot.start === selected;
          return (
            <li key={slot.start} className="flex flex-wrap gap-2">
              <button
                type="button"
                data-slot={slot.start}
                aria-pressed={isSelected}
                onKeyDown={onKeyDown}
                className={cn(
                  'h-11 min-w-0 flex-1 whitespace-nowrap rounded-lg border px-2 text-sm font-semibold tabular-nums transition-[background-color,border-color,color,box-shadow] duration-150',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
                  isSelected
                    ? 'border-primary bg-accent text-accent-foreground ring-4 ring-primary/15'
                    : 'border-border bg-card text-foreground shadow-xs hover:border-primary hover:text-primary',
                )}
                onClick={() => {
                  onSelect(slot.start);
                }}
              >
                {label}
                {seats !== null && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">· {seats}</span>
                )}
              </button>
              {isSelected && (
                <Button
                  type="button"
                  className="h-11 flex-1 animate-in fade-in slide-in-from-left-2 duration-200"
                  disabled={pending}
                  onClick={onConfirm}
                >
                  Next
                </Button>
              )}
              {isSelected && selectedDetail !== undefined && (
                <div className="basis-full">{selectedDetail(slot.start)}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
