import { AlertTriangle, Lock } from 'lucide-react';
import * as React from 'react';

import type { CalendarItem } from '@scheduler/shared';
import { cn } from '@scheduler/ui';

import { itemLabel, itemTitle, timeRange } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

/** Readable text on an event-type colour (WCAG relative luminance, sRGB). */
function textOn(hex: string): string {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.4 ? '#0f172a' : '#ffffff';
}

/** Busy time is texture, not a meeting: a hatched band in the calendar's colour. */
const hatched = (color: string | null): React.CSSProperties => ({
  backgroundImage: `repeating-linear-gradient(135deg, transparent 0 6px, ${
    color ?? '#94a3b8'
  }33 6px 12px)`,
  borderColor: color ?? '#94a3b8',
});

interface EventChipProps {
  item: CalendarItem;
  format: DisplayFormat;
  /** Hide the time line (month cells, all-day lane). */
  compact?: boolean;
  onOpen?: ((item: CalendarItem, anchor: HTMLElement) => void) | undefined;
  className?: string;
  style?: React.CSSProperties;
  /** Grid placement for tests and E2E snapshots (`data-column`, `data-rows`). */
  placement?: { column: number; top: number; bottom: number } | undefined;
}

/**
 * One item. Bookings are solid in their event colour, busy time is hatched, blocks carry a lock,
 * focus blocks are a tinted band, holidays and vacations are all-day pills. Bookings, busy time
 * and blocks are buttons (drawer, details, delete); the rest only inform.
 */
export const EventChip = React.memo(function EventChip({
  item,
  format,
  compact = false,
  onOpen,
  className,
  style,
  placement,
}: EventChipProps) {
  const data =
    placement === undefined
      ? {}
      : {
          'data-column': String(placement.column),
          'data-rows': `${String(placement.top)}-${String(placement.bottom)}`,
        };
  const label = itemLabel(item, format);
  const title = itemTitle(item);
  const time =
    !compact && 'startUtc' in item && !(item.kind === 'busy' && item.isAllDay)
      ? timeRange(item.startUtc, item.endUtc, format)
      : null;
  const base =
    'flex min-h-0 w-full flex-col overflow-hidden rounded-md border px-1.5 py-1 text-left text-xs leading-tight';

  if (item.kind === 'focus') {
    return (
      <div
        role="note"
        aria-label={label}
        className={cn(
          base,
          'border-dashed border-violet-400 bg-violet-500/10 text-violet-900 dark:text-violet-200',
          className,
        )}
        style={style}
        {...data}
      >
        <span className="truncate font-medium">{title}</span>
      </div>
    );
  }
  if (item.kind === 'holiday' || item.kind === 'vacation') {
    return (
      <div
        role="note"
        aria-label={label}
        className={cn(
          base,
          item.kind === 'holiday'
            ? 'border-amber-300 bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100'
            : 'border-teal-300 bg-teal-100 text-teal-950 dark:bg-teal-500/20 dark:text-teal-100',
          className,
        )}
        style={style}
        {...data}
      >
        <span className="truncate font-medium">{title}</span>
      </div>
    );
  }

  const look: { className: string; style: React.CSSProperties } =
    item.kind === 'booking'
      ? {
          // Pending reads as a dashed outline as well as a lighter fill, never colour alone.
          className: cn(
            'border-transparent',
            item.status === 'PENDING' && 'border-dashed border-current opacity-80',
          ),
          style: { backgroundColor: item.eventTypeColor, color: textOn(item.eventTypeColor) },
        }
      : item.kind === 'busy'
        ? { className: 'bg-muted/60 text-foreground', style: hatched(item.calendarColor) }
        : {
            className: 'border-foreground/25 bg-muted text-foreground',
            style: {},
          };
  const pending = item.kind === 'block' && item.externalEventId === '';

  return (
    <button
      type="button"
      aria-label={pending ? `${label}, saving` : label}
      aria-busy={pending ? true : undefined}
      disabled={pending}
      className={cn(
        base,
        'cursor-pointer transition-[box-shadow,filter] hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        look.className,
        className,
      )}
      style={{ ...look.style, ...style }}
      {...data}
      onClick={(event) => {
        onOpen?.(item, event.currentTarget);
      }}
    >
      <span className="flex items-center gap-1 font-medium">
        {item.kind === 'block' && <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />}
        {item.kind === 'booking' && item.needsAttention !== null && (
          <AlertTriangle
            className="h-3 w-3 shrink-0 text-amber-500 drop-shadow"
            aria-hidden="true"
          />
        )}
        <span className="truncate">{title}</span>
      </span>
      {time !== null && <span className="truncate opacity-80">{time}</span>}
    </button>
  );
});
