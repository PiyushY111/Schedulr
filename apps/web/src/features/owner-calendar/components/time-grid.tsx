import * as React from 'react';

import type { CalendarItem } from '@scheduler/shared';
import { cn } from '@scheduler/ui';

import { formatDayHeading, fromIsoUtc } from '../../../lib/time.ts';
import type { LocalDate } from '../../../lib/time.ts';
import { isAllDay } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';
import { layoutEvents } from '../lib/layout-events.ts';
import { buildTimeGrid, CELL_MS, rowAt, rowLabel, rowSpan } from '../lib/time-rows.ts';
import type { DayColumn, TimeRow } from '../lib/time-rows.ts';

import { EventChip } from './event-chip.tsx';

/** Pixel height of one 15-minute row. */
const ROW_PX = 18;
/** Header row and all-day lane come before the time rows (1-based CSS grid lines). */
const FIRST_TIME_ROW = 3;
const SCROLL_TO_MINUTE = 8 * 60;
const ROWS_PER_HOUR = 4;

export interface EmptyCell {
  start: number;
  anchor: HTMLElement;
}

interface TimeGridProps {
  dates: readonly LocalDate[];
  items: readonly CalendarItem[];
  format: DisplayFormat;
  now: number;
  onEmptyCell: (cell: EmptyCell) => void;
  onOpenItem: (item: CalendarItem, anchor: HTMLElement) => void;
}

type TimedItem = Extract<CalendarItem, { startUtc: string }>;

interface Positioned {
  item: TimedItem;
  key: string;
  column: number;
  top: number;
  bottom: number;
  lane: number;
  lanes: number;
}

const itemKey = (item: CalendarItem, index: number): string =>
  'id' in item ? `${item.kind}-${item.id}` : `${item.kind}-${String(index)}`;

/** Every timed item of every column, with its rows and its lane among overlaps. */
function positionItems(
  columns: readonly DayColumn[],
  items: readonly CalendarItem[],
): Positioned[] {
  const timed = items
    .map((item, index) => ({ item, key: itemKey(item, index) }))
    .filter((entry): entry is { item: TimedItem; key: string } => !isAllDay(entry.item));
  return columns.flatMap((column, columnIndex) => {
    const inColumn = timed.flatMap(({ item, key }) => {
      const start = fromIsoUtc(item.startUtc);
      const end = fromIsoUtc(item.endUtc);
      const span = rowSpan(column, start, end);
      return span === null ? [] : [{ item, key, start, end, ...span }];
    });
    // Focus blocks are a band behind the others: they take no lane.
    const lanes = layoutEvents(
      inColumn
        .filter((entry) => entry.item.kind !== 'focus')
        .map((entry) => ({ id: entry.key, start: entry.start, end: entry.end })),
    );
    return inColumn.map((entry) => {
      const placed = lanes.get(entry.key) ?? { column: 0, columns: 1 };
      return {
        item: entry.item,
        key: `${entry.key}-${String(columnIndex)}`,
        column: columnIndex,
        top: entry.top,
        bottom: entry.bottom,
        lane: placed.column,
        lanes: placed.columns,
      };
    });
  });
}

/** All-day items touching a column's date. */
function allDayOn(column: DayColumn, items: readonly CalendarItem[]): CalendarItem[] {
  return items.filter((item) => {
    if (item.kind === 'holiday') return item.date === column.date;
    if (item.kind === 'vacation')
      return item.startDate <= column.date && column.date <= item.endDate;
    if (item.kind === 'busy' && item.isAllDay)
      return fromIsoUtc(item.startUtc) < column.end && fromIsoUtc(item.endUtc) > column.start;
    return false;
  });
}

const cellId = (gridId: string, row: number, column: number) =>
  `${gridId}-r${String(row)}-c${String(column)}`;

interface RowProps {
  gridId: string;
  row: TimeRow;
  index: number;
  columns: readonly DayColumn[];
  dayNames: readonly string[];
  label: string;
  /** The focusable column on this row (roving tabindex), or -1. */
  activeColumn: number;
}

/** One 15-minute row of cells; memoized so moving focus re-renders two rows, not the grid. */
const TimeRowCells = React.memo(function TimeRowCells({
  gridId,
  row,
  index,
  columns,
  dayNames,
  label,
  activeColumn,
}: RowProps) {
  const gridRow = FIRST_TIME_ROW + index;
  const hourStart = row.minute % 60 === 0;
  return (
    <div role="row" aria-rowindex={index + 3} className="contents">
      <div
        role="rowheader"
        className={cn(
          'sticky left-0 z-10 bg-card pr-2 text-right text-xs leading-none text-muted-foreground tabular-nums',
          hourStart ? '-translate-y-1.5' : 'sr-only',
        )}
        style={{ gridColumn: 1, gridRow }}
      >
        {label}
      </div>
      {columns.map((column, columnIndex) => {
        const instant = column.cells[index] ?? null;
        const gap = instant === null;
        return (
          <div
            key={column.date}
            id={cellId(gridId, index, columnIndex)}
            role="gridcell"
            tabIndex={columnIndex === activeColumn ? 0 : -1}
            aria-label={`${dayNames[columnIndex] ?? ''}, ${label}${gap ? ', skipped (clocks change)' : ''}`}
            aria-disabled={gap ? true : undefined}
            data-row={index}
            data-column={columnIndex}
            className={cn(
              'border-l focus-visible:relative focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              hourStart ? 'border-t border-t-border' : 'border-t border-t-border/30',
              gap
                ? 'cursor-not-allowed bg-[repeating-linear-gradient(45deg,transparent_0_4px,var(--color-muted)_4px_8px)]'
                : 'cursor-pointer hover:bg-accent/60',
            )}
            style={{ gridColumn: columnIndex + 2, gridRow }}
          />
        );
      })}
    </div>
  );
});

/**
 * Day and week views: a CSS grid of 15-minute cells in the display zone (built from real
 * instants, so DST days have 23 or 25 hours), an all-day lane, and the items laid over the
 * cells. Arrow keys move between cells; Enter or a click on an empty cell opens the popover.
 */
export function TimeGrid({ dates, items, format, now, onEmptyCell, onOpenItem }: TimeGridProps) {
  const gridId = React.useId().replaceAll(':', '');
  const scroller = React.useRef<HTMLDivElement>(null);
  const model = React.useMemo(() => buildTimeGrid(dates, format.zone), [dates, format.zone]);
  const { rows, columns } = model;
  const positioned = React.useMemo(() => positionItems(columns, items), [columns, items]);
  const allDay = React.useMemo(
    () => columns.map((column) => allDayOn(column, items)),
    [columns, items],
  );
  const dayNames = React.useMemo(
    () => dates.map((date) => formatDayHeading(date, format.locale)),
    [dates, format.locale],
  );
  const labels = React.useMemo(
    () => rows.map((row) => rowLabel(row, format.hour12)),
    [rows, format.hour12],
  );
  const firstWorkingRow = Math.max(
    rows.findIndex((row) => row.minute >= SCROLL_TO_MINUTE),
    0,
  );
  const [active, setActive] = React.useState({ row: firstWorkingRow, column: 0 });
  const focusNext = React.useRef(false);

  // Start the view at the working morning, not at midnight.
  React.useEffect(() => {
    const cell = document.getElementById(cellId(gridId, firstWorkingRow, 0));
    if (scroller.current && cell) scroller.current.scrollTop = Math.max(cell.offsetTop - 48, 0);
  }, [gridId, firstWorkingRow]);

  React.useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    document.getElementById(cellId(gridId, active.row, active.column))?.focus();
  }, [active, gridId]);

  const openCell = (row: number, column: number, anchor: HTMLElement) => {
    const start = columns[column]?.cells[row] ?? null;
    if (start !== null) onEmptyCell({ start, anchor });
  };

  const cellOf = (target: EventTarget) => {
    const element = target as HTMLElement;
    if (element.dataset.row === undefined || element.dataset.column === undefined) return null;
    return { row: Number(element.dataset.row), column: Number(element.dataset.column), element };
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const cell = cellOf(event.target);
    if (cell === null) return;
    const lastRow = rows.length - 1;
    const lastColumn = columns.length - 1;
    const moves: Record<string, () => { row: number; column: number }> = {
      ArrowUp: () => ({ row: Math.max(cell.row - 1, 0), column: cell.column }),
      ArrowDown: () => ({ row: Math.min(cell.row + 1, lastRow), column: cell.column }),
      ArrowLeft: () => ({ row: cell.row, column: Math.max(cell.column - 1, 0) }),
      ArrowRight: () => ({ row: cell.row, column: Math.min(cell.column + 1, lastColumn) }),
      PageUp: () => ({ row: Math.max(cell.row - ROWS_PER_HOUR, 0), column: cell.column }),
      PageDown: () => ({ row: Math.min(cell.row + ROWS_PER_HOUR, lastRow), column: cell.column }),
      Home: () => ({ row: cell.row, column: 0 }),
      End: () => ({ row: cell.row, column: lastColumn }),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      focusNext.current = true;
      setActive(move());
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openCell(cell.row, cell.column, cell.element);
    }
  };

  const nowColumn = columns.findIndex((column) => now >= column.start && now < column.end);
  const nowDay = columns[nowColumn];
  const nowRow = nowDay === undefined ? -1 : rowAt(nowDay, now);
  const nowCell = nowDay?.cells[nowRow] ?? null;
  const template = `4.5rem repeat(${String(columns.length)}, minmax(6.5rem, 1fr))`;

  return (
    <div ref={scroller} className="max-h-[70vh] overflow-auto rounded-xl border bg-card">
      <div
        className="relative grid"
        style={{
          gridTemplateColumns: template,
          gridTemplateRows: `auto auto repeat(${String(rows.length)}, ${String(ROW_PX)}px)`,
        }}
      >
        <div
          role="grid"
          tabIndex={-1}
          aria-label={
            dates.length === 1 ? `Day of ${dayNames[0] ?? ''}` : `Week of ${dayNames[0] ?? ''}`
          }
          aria-rowcount={rows.length + 2}
          aria-colcount={columns.length + 1}
          className="contents"
          onKeyDown={onKeyDown}
          onClick={(event) => {
            const cell = cellOf(event.target);
            if (cell === null) return;
            setActive({ row: cell.row, column: cell.column });
            openCell(cell.row, cell.column, cell.element);
          }}
        >
          <div role="row" aria-rowindex={1} className="contents">
            <div
              role="columnheader"
              className="sticky top-0 z-20 border-b bg-card"
              style={{ gridColumn: 1, gridRow: 1 }}
            >
              <span className="sr-only">Time</span>
            </div>
            {dayNames.map((name, index) => (
              <div
                key={name}
                role="columnheader"
                className="sticky top-0 z-20 border-b border-l bg-card px-2 py-2.5 text-center text-sm font-semibold"
                style={{ gridColumn: index + 2, gridRow: 1 }}
              >
                {name}
              </div>
            ))}
          </div>
          <div role="row" aria-rowindex={2} className="contents">
            <div
              role="rowheader"
              className="border-b pr-2 pt-1 text-right text-xs text-muted-foreground"
              style={{ gridColumn: 1, gridRow: 2 }}
            >
              All day
            </div>
            {allDay.map((list, index) => (
              <div
                key={columns[index]?.date ?? index}
                role="gridcell"
                className="min-h-8 space-y-1 border-b border-l p-1"
                style={{ gridColumn: index + 2, gridRow: 2 }}
              >
                {list.map((item, itemIndex) => (
                  <EventChip
                    key={itemKey(item, itemIndex)}
                    item={item}
                    format={format}
                    compact
                    onOpen={onOpenItem}
                  />
                ))}
              </div>
            ))}
          </div>
          {rows.map((row, index) => (
            <TimeRowCells
              key={row.key}
              gridId={gridId}
              row={row}
              index={index}
              columns={columns}
              dayNames={dayNames}
              label={labels[index] ?? ''}
              activeColumn={active.row === index ? active.column : -1}
            />
          ))}
        </div>

        <div role="group" aria-label="Calendar items" className="contents">
          {positioned.map((entry) => {
            const focus = entry.item.kind === 'focus';
            return (
              <EventChip
                key={entry.key}
                item={entry.item}
                format={format}
                compact={entry.bottom - entry.top < 2}
                onOpen={onOpenItem}
                placement={{ column: entry.column, top: entry.top, bottom: entry.bottom }}
                className={cn('relative', focus ? 'pointer-events-none z-[1]' : 'z-[2]')}
                style={{
                  gridColumn: entry.column + 2,
                  gridRow: `${String(FIRST_TIME_ROW + entry.top)} / ${String(
                    FIRST_TIME_ROW + entry.bottom,
                  )}`,
                  ...(focus
                    ? {}
                    : {
                        width: `calc(${String(100 / entry.lanes)}% - 2px)`,
                        marginLeft: `${String((100 * entry.lane) / entry.lanes)}%`,
                      }),
                }}
              />
            );
          })}
          {nowCell !== null && (
            <div
              aria-hidden="true"
              className="pointer-events-none relative z-[3] h-0.5 self-start bg-primary before:absolute before:-left-1 before:-top-[3px] before:h-2 before:w-2 before:rounded-full before:bg-primary"
              style={{
                gridColumn: nowColumn + 2,
                gridRow: FIRST_TIME_ROW + nowRow,
                transform: `translateY(${String(((now - nowCell) / CELL_MS) * ROW_PX)}px)`,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
