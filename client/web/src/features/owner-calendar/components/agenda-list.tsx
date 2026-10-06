import type { CalendarItem } from '@scheduler/shared';

import { addDays, fromIsoUtc, startOfLocalDay } from '../../../lib/time.ts';
import type { LocalDate } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { isAllDay } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

import { EventChip } from './event-chip.tsx';

interface AgendaListProps {
  dates: readonly LocalDate[];
  items: readonly CalendarItem[];
  format: DisplayFormat;
  onOpenItem: (item: CalendarItem, anchor: HTMLElement) => void;
}

/** The list alternative to the grid (small screens): each day's items, in order. */
export function AgendaList({ dates, items, format, onOpenItem }: AgendaListProps) {
  return (
    <ol className="space-y-4" aria-label="Agenda">
      {dates.map((date) => {
        const start = startOfLocalDay(date, format.zone);
        const end = startOfLocalDay(addDays(date, 1), format.zone);
        const day = items
          .filter((item) => {
            if (item.kind === 'holiday') return item.date === date;
            if (item.kind === 'vacation') return item.startDate <= date && date <= item.endDate;
            return fromIsoUtc(item.startUtc) < end && fromIsoUtc(item.endUtc) > start;
          })
          .sort(
            (a, b) =>
              Number(isAllDay(b)) - Number(isAllDay(a)) ||
              ('startUtc' in a ? fromIsoUtc(a.startUtc) : start) -
                ('startUtc' in b ? fromIsoUtc(b.startUtc) : start),
          );
        const headingId = `agenda-${date}`;
        return (
          <li key={date} aria-labelledby={headingId} className="space-y-2">
            <h3 id={headingId} className="text-sm font-semibold">
              {longDate(date, format.locale)}
            </h3>
            {day.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing scheduled.</p>
            ) : (
              <ul className="space-y-1.5">
                {day.map((item, index) => (
                  <li
                    key={'id' in item ? `${item.kind}-${item.id}` : `${item.kind}-${String(index)}`}
                  >
                    <EventChip item={item} format={format} onOpen={onOpenItem} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
