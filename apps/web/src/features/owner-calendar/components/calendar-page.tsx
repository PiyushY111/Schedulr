import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';

import type { CalendarItem, CalendarMeta, Me } from '@scheduler/shared';
import { Alert, Button, cn, NativeSelect, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { PageHeader } from '../../../components/page-header.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import {
  detectBrowserZone,
  formatDayHeading,
  fromIsoUtc,
  localDateOf,
  MINUTE_MS,
  toIsoUtc,
} from '../../../lib/time.ts';
import type { LocalDate } from '../../../lib/time.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { longDate, monthOf, monthTitle } from '../../availability/lib/calendar.ts';
import { OneOffDialog } from '../../links/components/one-off-dialog.tsx';
import { BookingDrawer } from '../../owner-bookings/components/booking-drawer.tsx';
import { QuickShareDialog } from '../../share-snippets/components/quick-share-dialog.tsx';
import { useCalendarRange, useCreateBlock, useDeleteBlock } from '../api/calendar.ts';
import type { DisplayFormat } from '../lib/labels.ts';
import { rangeOf, shiftDate, visibleDates } from '../lib/range.ts';
import type { CalendarView } from '../lib/range.ts';
import { useCalendarParams } from '../lib/use-calendar-params.ts';
import { useNow } from '../lib/use-now.ts';

import { AgendaList } from './agenda-list.tsx';
import { EmptySlotPopover } from './empty-slot-popover.tsx';
import { ItemPopover } from './item-popover.tsx';
import { MonthGrid } from './month-grid.tsx';
import { OwnerBookingDialog } from './owner-booking-dialog.tsx';
import type { BookingDraft } from './owner-booking-dialog.tsx';
import { TimeGrid } from './time-grid.tsx';
import type { EmptyCell } from './time-grid.tsx';

const VIEW_LABELS: Record<CalendarView, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  agenda: 'Agenda',
};
const STEP_NAMES: Record<CalendarView, string> = {
  day: 'day',
  week: 'week',
  month: 'month',
  agenda: 'week',
};
const SYNC_TICK_MS = 5_000;
const SECONDS_PER_MINUTE = 60;

function syncedText(lastSyncedAt: string | null, now: number): string {
  if (lastSyncedAt === null) return 'Not synced yet';
  const seconds = Math.max(0, Math.round((now - fromIsoUtc(lastSyncedAt)) / 1000));
  if (seconds < SECONDS_PER_MINUTE) return `Synced ${String(seconds)} s ago`;
  return `Synced ${String(Math.round(seconds / SECONDS_PER_MINUTE))} min ago`;
}

/** "Synced 5 s ago", ticking on its own so the grid never re-renders for it. */
function SyncStatus({ meta }: { meta: CalendarMeta }) {
  const now = useNow(SYNC_TICK_MS);
  const broken = meta.calendars.some((calendar) => calendar.status === 'ERROR');
  if (meta.calendars.length === 0) {
    return (
      <Link
        to="/app/integrations"
        className="text-sm text-primary underline-offset-4 hover:underline"
      >
        Connect Google Calendar
      </Link>
    );
  }
  return (
    <span className={cn('text-sm', broken ? 'text-destructive' : 'text-muted-foreground')}>
      {broken ? (
        <Link to="/app/integrations" className="underline-offset-4 hover:underline">
          A calendar has a sync problem
        </Link>
      ) : (
        syncedText(meta.lastSyncedAt, now)
      )}
    </span>
  );
}

function rangeTitle(
  view: CalendarView,
  dates: readonly LocalDate[],
  date: string,
  locale: string,
): string {
  if (view === 'day') return longDate(date, locale);
  if (view === 'month') return monthTitle(monthOf(date), locale);
  const first = dates[0];
  const last = dates.at(-1);
  if (first === undefined || last === undefined) return '';
  return `${formatDayHeading(first, locale)} – ${formatDayHeading(last, locale)}`;
}

function CalendarBody({ me }: { me: Me }) {
  const params = useCalendarParams(me.timeZone);
  const { view, date, zone } = params;
  const navigate = useNavigate();
  const format: DisplayFormat = React.useMemo(
    () => ({ zone, hour12: me.timeFormat === 'H12', locale: me.locale }),
    [zone, me.timeFormat, me.locale],
  );
  const dates = React.useMemo(
    () => visibleDates(view, date, me.weekStart),
    [view, date, me.weekStart],
  );
  const range = rangeOf(dates, zone);
  const neighbours = [-1, 1].map((delta) =>
    rangeOf(visibleDates(view, shiftDate(view, date, delta), me.weekStart), zone),
  );
  const calendar = useCalendarRange(range, neighbours);
  const now = useNow();
  const today = localDateOf(now, zone);

  const [emptyCell, setEmptyCell] = React.useState<EmptyCell | null>(null);
  const [openItem, setOpenItem] =
    React.useState<React.ComponentProps<typeof ItemPopover>['open']>(null);
  const [drawerUid, setDrawerUid] = React.useState<string | undefined>(undefined);
  const [draft, setDraft] = React.useState<BookingDraft | null>(null);
  /** Phase 11 M3: the "One-off meeting" dialog. */
  const [oneOffOpen, setOneOffOpen] = React.useState(false);
  const [shareOpen, setShareOpen] = React.useState(false);
  const createBlock = useCreateBlock();
  const deleteBlock = useDeleteBlock();

  const onOpenItem = React.useCallback((item: CalendarItem, anchor: HTMLElement) => {
    if (item.kind === 'booking') setDrawerUid(item.id);
    else if (item.kind === 'busy' || item.kind === 'block') setOpenItem({ item, anchor });
  }, []);
  const onEmptyCell = React.useCallback((cell: EmptyCell) => {
    setEmptyCell(cell);
  }, []);

  const block = (start: number, minutes: number) => {
    setEmptyCell(null);
    createBlock.mutate(
      {
        block: { startUtc: toIsoUtc(start), endUtc: toIsoUtc(start + minutes * MINUTE_MS) },
        key: crypto.randomUUID(),
      },
      {
        onSuccess: () => {
          toast.success('Time blocked in your Google calendar');
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) {
            toast.error(error.message, {
              action: {
                label: 'Open Integrations',
                onClick: () => {
                  void navigate('/app/integrations');
                },
              },
            });
            return;
          }
          toast.error(`Could not block that time: ${formErrorMessage(error)}`);
        },
      },
    );
  };

  const items = calendar.data?.items ?? [];
  const stepName = STEP_NAMES[view];
  const browserZone = detectBrowserZone();
  const cellDay =
    emptyCell === null ? '' : longDate(localDateOf(emptyCell.start, zone), format.locale);

  return (
    <div>
      <PageHeader
        title="Calendar"
        description="Everything that blocks your booking page: meetings, busy time from your calendars, and blocks you add."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setShareOpen(true);
              }}
            >
              Share times
            </Button>
            <Button
              onClick={() => {
                setOneOffOpen(true);
              }}
            >
              One-off meeting
            </Button>
          </>
        }
      />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2 sm:p-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              params.set({ date: today });
            }}
          >
            Today
          </Button>
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Previous ${stepName}`}
              onClick={() => {
                params.set({ date: shiftDate(view, date, -1) });
              }}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Next ${stepName}`}
              onClick={() => {
                params.set({ date: shiftDate(view, date, 1) });
              }}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <h2 className="mr-auto px-1 text-lg font-bold tracking-tight" aria-live="polite">
            {rangeTitle(view, dates, date, format.locale)}
          </h2>
          {calendar.data && <SyncStatus meta={calendar.data.meta} />}
          <span
            className="text-muted-foreground"
            title="The calendar shows what blocks your booking page: free, declined or ignored Google events are left out."
          >
            <Info className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">
              The calendar shows what blocks your booking page: free, declined or ignored Google
              events are left out.
            </span>
          </span>
          {browserZone !== me.timeZone && (
            <NativeSelect
              aria-label="Time zone"
              className="h-9 w-auto"
              value={params.zoneMode}
              onChange={(event) => {
                params.set({ zoneMode: event.target.value === 'browser' ? 'browser' : 'owner' });
              }}
            >
              <option value="owner">{me.timeZone} (yours)</option>
              <option value="browser">{browserZone} (this device)</option>
            </NativeSelect>
          )}
          <div role="group" aria-label="View" className="flex rounded-lg bg-muted p-1">
            {(Object.keys(VIEW_LABELS) as CalendarView[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === view}
                className="h-7 rounded-md px-3 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs motion-reduce:transition-none"
                onClick={() => {
                  params.set({ view: option });
                }}
              >
                {VIEW_LABELS[option]}
              </button>
            ))}
          </div>
        </div>

        {calendar.data?.meta.pausedAt && (
          <Alert variant="warning">Bookings are paused: nobody can book you right now.</Alert>
        )}

        {calendar.isError ? (
          <FormAlert message={formErrorMessage(calendar.error)} />
        ) : calendar.isPending ? (
          <div role="status" aria-label="Loading the calendar">
            <Skeleton className="h-[60vh] w-full rounded-xl" />
          </div>
        ) : view === 'month' ? (
          <MonthGrid
            dates={dates}
            month={monthOf(date)}
            today={today}
            items={items}
            format={format}
            onOpenItem={onOpenItem}
            onOpenDay={(day) => {
              params.set({ view: 'day', date: day });
            }}
          />
        ) : view === 'agenda' ? (
          <AgendaList dates={dates} items={items} format={format} onOpenItem={onOpenItem} />
        ) : (
          <TimeGrid
            dates={dates}
            items={items}
            format={format}
            now={now}
            onEmptyCell={onEmptyCell}
            onOpenItem={onOpenItem}
          />
        )}

        <EmptySlotPopover
          cell={emptyCell}
          format={format}
          dayLabel={cellDay}
          blocking={createBlock.isPending}
          onClose={() => {
            setEmptyCell(null);
          }}
          onBlock={block}
          onBook={(start, minutes) => {
            setEmptyCell(null);
            setDraft({ start, minutes });
          }}
        />
        <ItemPopover
          open={openItem}
          format={format}
          deleting={deleteBlock.isPending}
          onClose={() => {
            setOpenItem(null);
          }}
          onDeleteBlock={(externalEventId) => {
            deleteBlock.mutate(externalEventId, {
              onSuccess: () => {
                setOpenItem(null);
                toast.success('Block deleted');
              },
              onError: (error) => {
                toast.error(formErrorMessage(error));
              },
            });
          }}
        />
        <OneOffDialog open={oneOffOpen} onOpenChange={setOneOffOpen} />
        <QuickShareDialog open={shareOpen} onOpenChange={setShareOpen} />
        <OwnerBookingDialog
          draft={draft}
          me={me}
          format={format}
          onClose={() => {
            setDraft(null);
          }}
        />
        <BookingDrawer
          uid={drawerUid}
          zone={zone}
          hour12={format.hour12}
          locale={format.locale}
          onClose={() => {
            setDrawerUid(undefined);
          }}
        />
      </div>
    </div>
  );
}

/** `/app/calendar` (Phase 9 M9): bookings, Google busy time, blocks and time off together. */
export function CalendarPage() {
  useDocumentTitle('Calendar');
  const { data: me } = useQuery(meQueryOptions);
  if (!me) {
    return (
      <div role="status" aria-label="Loading the calendar">
        <Skeleton className="h-[60vh] w-full rounded-xl" />
      </div>
    );
  }
  return <CalendarBody me={me} />;
}
