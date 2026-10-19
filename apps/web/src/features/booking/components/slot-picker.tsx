import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import * as React from 'react';

import type { WaitlistTargetInput } from '@scheduler/shared';
import { Alert, Button, cn, Skeleton, toast } from '@scheduler/ui';

import { usePreferredZone } from '../../../components/time-zone-picker/index.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { monthOf, monthTitle, shiftMonth } from '../../availability/lib/calendar.ts';
import { slotsQuery } from '../api/queries.ts';
import type { SlotsParams } from '../api/queries.ts';
import type { BookingSearch, BookingSearchPatch } from '../hooks/use-booking-search-params.ts';
import { useHoldSession } from '../hooks/use-hold-session.ts';
import { usePreferredTimeFormat } from '../hooks/use-time-format.ts';
import type { TimeFormat } from '../hooks/use-time-format.ts';
import {
  browserLocale,
  dayHeading,
  localeWeekStart,
  monthRange,
  zoneWithOffset,
} from '../lib/format.ts';

import { MonthCalendar } from './month-calendar.tsx';
import { SlotList } from './slot-list.tsx';
import { TimeFormatToggle } from './time-format-toggle.tsx';
import { TimeZoneSelect } from './time-zone-select.tsx';
import { WaitlistTimes } from './waitlist-times.tsx';

/** How far "jump to the next available date" looks ahead. */
const LOOKAHEAD_MONTHS = 12;

export interface SlotChoice {
  startUtc: string;
  zone: IanaZone;
  format: TimeFormat;
}

interface SlotPickerProps {
  username: string;
  slug: string;
  /** Phase 11 M2: the times a single-use link offers. */
  linkToken?: string | undefined;
  /** Phase 11: a reschedule picks from the times its manage token offers. */
  manageToken?: string | undefined;
  duration: number;
  /** The host fixed the zone for this event: no zone choice. */
  fixedZone?: string | undefined;
  /** Zone to start in when the URL names none (a reschedule starts in the booking's zone). */
  defaultZone?: string | undefined;
  /** Open on this date's month when the URL names none (the day after the host's vacation). */
  startDate?: string | undefined;
  search: BookingSearch;
  update: (patch: BookingSearchPatch) => void;
  pending: boolean;
  onConfirm: (choice: SlotChoice) => void;
  /** Spacing for both grid columns (the booking page pads them; the reschedule flow does not). */
  columnClassName?: string | undefined;
  /** Phase 12: extra detail under the chosen time (who joined a group session). */
  selectedDetail?: ((start: string) => React.ReactNode) | undefined;
  /** Phase 13 M6: the event has a waitlist: full times (and days) can be waited for. */
  onJoinWaitlist?: ((target: WaitlistTargetInput, zone: IanaZone) => void) | undefined;
}

/**
 * Month calendar, zone and 12/24 h controls, and the chosen day's times: two grid columns.
 * Used to book (M9) and to reschedule (M10); the URL (`search`) holds every choice.
 */
export function SlotPicker({
  username,
  slug,
  linkToken,
  manageToken,
  duration,
  fixedZone,
  defaultZone,
  startDate,
  search,
  update,
  pending,
  onConfirm,
  columnClassName,
  selectedDetail,
  onJoinWaitlist,
}: SlotPickerProps) {
  const locale = browserLocale();
  const queryClient = useQueryClient();
  const session = useHoldSession();
  const [storedZone, storeZone] = usePreferredZone();
  const [storedFormat, storeFormat] = usePreferredTimeFormat();
  const [jumping, setJumping] = React.useState(false);

  const zone = parseZone(fixedZone ?? search.tz ?? defaultZone ?? storedZone);
  const format = search.fmt ?? storedFormat;
  const currentMonth = monthOf(localDateOf(now(), zone));
  const slotDate = search.slot ? localDateOf(fromIsoUtc(search.slot), zone) : undefined;
  const selectedDate = search.date ?? slotDate;
  const shownDate = selectedDate ?? startDate;
  const wanted = search.month ?? (shownDate ? monthOf(shownDate) : currentMonth);
  const month = wanted < currentMonth ? currentMonth : wanted;

  const paramsFor = (target: string): SlotsParams => ({
    username,
    slug,
    linkToken,
    manageToken,
    ...monthRange(target),
    tz: zone,
    duration,
  });
  const slots = useQuery(slotsQuery(paramsFor(month), session));
  const counts = React.useMemo(
    () =>
      slots.data
        ? new Map(slots.data.days.map((day) => [day.date, day.slots.length] as const))
        : undefined,
    [slots.data],
  );
  const daySlots =
    selectedDate === undefined
      ? undefined
      : slots.data?.days.find((day) => day.date === selectedDate)?.slots;
  // Phase 13 M6: full times, and the dates with nothing but full times (still pickable).
  const waitlistOn = onJoinWaitlist !== undefined;
  const fullDays = React.useMemo(
    () => (waitlistOn ? (slots.data?.full ?? []) : []),
    [slots.data, waitlistOn],
  );
  const waitlistDates = React.useMemo(
    () => new Set(fullDays.filter((day) => !(counts?.get(day.date) ?? 0)).map((day) => day.date)),
    [fullDays, counts],
  );
  const dayFull = fullDays.find((day) => day.date === selectedDate)?.slots ?? [];

  const jumpToNextAvailable = async () => {
    setJumping(true);
    try {
      for (let step = 1; step <= LOOKAHEAD_MONTHS; step += 1) {
        const target = shiftMonth(month, step);
        const found = await queryClient.query(slotsQuery(paramsFor(target), session));
        const first = found.days.find((day) => day.slots.length > 0);
        if (first) {
          update({ month: target, date: first.date, slot: undefined });
          return;
        }
      }
      toast.info('No times are open in the coming months.');
    } catch (error) {
      toast.error(formErrorMessage(error));
    } finally {
      setJumping(false);
    }
  };

  const emptyMonth = slots.data?.days.length === 0;
  return (
    <>
      <div className={cn('space-y-4', columnClassName)}>
        <MonthCalendar
          month={month}
          minMonth={currentMonth}
          weekStart={localeWeekStart(locale)}
          locale={locale}
          selected={selectedDate}
          counts={counts}
          waitlistDates={waitlistDates}
          onSelect={(date) => {
            update({ date, month: monthOf(date), slot: undefined });
          }}
          onMonthChange={(target) => {
            update({ month: target });
          }}
          onPrefetchNext={() => {
            queryClient
              .query(slotsQuery(paramsFor(shiftMonth(month, 1)), session))
              .catch(() => undefined); // a warm-up only: the month loads again when shown
          }}
        />
        {slots.isError && (
          <Alert role="alert" className="flex items-center justify-between gap-4">
            <span>Times could not be loaded.</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void slots.refetch();
              }}
            >
              Try again
            </Button>
          </Alert>
        )}
        {emptyMonth && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-3 text-sm">
            <span>No times in {monthTitle(month, locale)}.</span>
            <Button
              size="sm"
              variant="outline"
              disabled={jumping}
              onClick={() => {
                void jumpToNextAvailable();
              }}
            >
              Jump to the next available date
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <TimeZoneSelect
            zone={zone}
            fixed={fixedZone !== undefined}
            onChange={(next) => {
              storeZone(next);
              update({ tz: next, slot: undefined });
            }}
          />
          <TimeFormatToggle
            value={format}
            onChange={(next) => {
              storeFormat(next);
              update({ fmt: next });
            }}
          />
        </div>
      </div>
      <div className={columnClassName}>
        {slots.isPending && selectedDate !== undefined && <Skeleton className="h-64 w-full" />}
        {selectedDate !== undefined && daySlots && (
          <SlotList
            heading={dayHeading(selectedDate, locale)}
            slots={daySlots}
            zone={zone}
            zoneLabel={zoneWithOffset(zone)}
            hour12={format === '12'}
            locale={locale}
            selected={search.slot}
            pending={pending}
            onSelect={(start) => {
              update({ slot: start });
            }}
            onConfirm={() => {
              if (search.slot !== undefined) onConfirm({ startUtc: search.slot, zone, format });
            }}
            selectedDetail={selectedDetail}
          />
        )}
        {selectedDate !== undefined && onJoinWaitlist !== undefined && (
          <WaitlistTimes
            date={selectedDate}
            full={dayFull}
            dayFull={(daySlots?.length ?? 0) === 0}
            zone={zone}
            hour12={format === '12'}
            locale={locale}
            onJoin={(target) => {
              onJoinWaitlist(target, zone);
            }}
          />
        )}
        {selectedDate === undefined && slots.isSuccess && !emptyMonth && (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
            <CalendarDays className="h-5 w-5" aria-hidden="true" />
            <p>Pick a date to see the times.</p>
          </div>
        )}
      </div>
    </>
  );
}
