import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { addDays, MAX_OVERRIDE_RANGE_DAYS } from '@scheduler/shared';
import type { OverrideBulk, OverrideView } from '@scheduler/shared';
import { Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { overridesQueryOptions, useBulkOverrides, useDeleteOverrides } from '../api/schedules.ts';
import { datesBetween, longDate } from '../lib/calendar.ts';
import type { TimeFormat } from '../lib/rules-form.ts';

import { OverrideCalendar } from './override-calendar.tsx';
import { OverrideDialog } from './override-dialog.tsx';
import { OverrideList } from './override-list.tsx';

interface OverridesPanelProps {
  scheduleId: string;
  today: string;
  weekStart: 'MONDAY' | 'SUNDAY';
  format: TimeFormat;
  locale: string;
}

const UPCOMING_DAYS = 90;

export function OverridesPanel({
  scheduleId,
  today,
  weekStart,
  format,
  locale,
}: OverridesPanelProps) {
  // One request covers the calendar (a year ahead) and the upcoming list.
  const to = addDays(today, MAX_OVERRIDE_RANGE_DAYS - 1);
  const { data: overrides = [] } = useQuery(overridesQueryOptions(scheduleId, today, to));
  const bulk = useBulkOverrides(scheduleId);
  const remove = useDeleteOverrides(scheduleId);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [anchor, setAnchor] = React.useState<string | undefined>();
  const [editing, setEditing] = React.useState<string[]>([]);
  const byDate = new Map(overrides.map((override) => [override.date, override]));
  const describe = (date: string) => longDate(date, locale);

  /** With nothing selected, an overridden date opens for editing; otherwise dates are picked. */
  const toggle = (date: string, extend: boolean) => {
    if (!extend && selected.length === 0 && byDate.has(date)) {
      open([date]);
      return;
    }
    if (extend && anchor !== undefined) {
      const run = datesBetween(anchor, date).filter((day) => day >= today);
      setSelected((current) => [...new Set([...current, ...run])].sort());
      return;
    }
    setAnchor(date);
    setSelected((current) =>
      current.includes(date) ? current.filter((day) => day !== date) : [...current, date].sort(),
    );
  };

  const open = (dates: string[]) => {
    bulk.reset();
    setEditing(dates);
  };

  const save = (value: OverrideBulk) => {
    bulk.mutate(value, {
      onSuccess: () => {
        toast.success(
          value.dates.length === 1
            ? 'Override saved'
            : `Overrides saved for ${String(value.dates.length)} dates`,
        );
        setEditing([]);
        setSelected([]);
      },
    });
  };

  const removeDates = (dates: string[]) => {
    remove.mutate(dates, {
      onSuccess: () => {
        toast.success('Override removed');
        setEditing([]);
        setSelected((current) => current.filter((date) => !dates.includes(date)));
      },
      onError: (error) => toast.error(formErrorMessage(error)),
    });
  };

  const single = editing.length === 1 ? byDate.get(editing[0] ?? '') : undefined;
  const upcoming = overrides.filter((override) => override.date <= addDays(today, UPCOMING_DAYS));
  const count = selected.length;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <OverrideCalendar
          today={today}
          selected={new Set(selected)}
          overridden={new Set(byDate.keys())}
          weekStart={weekStart}
          locale={locale}
          onToggle={toggle}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={count === 0}
            onClick={() => {
              open(selected);
            }}
          >
            {`Set hours for ${String(count)} ${count === 1 ? 'date' : 'dates'}`}
          </Button>
          {count > 0 && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSelected([]);
              }}
            >
              Clear selection
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Upcoming</h3>
        <OverrideList
          overrides={upcoming}
          format={format}
          describe={describe}
          onEdit={(override: OverrideView) => {
            open([override.date]);
          }}
          onRemove={(override: OverrideView) => {
            removeDates([override.date]);
          }}
        />
      </div>
      <OverrideDialog
        key={editing.join(',')}
        dates={editing}
        existing={single}
        format={format}
        describe={describe}
        saving={bulk.isPending}
        error={bulk.isError ? formErrorMessage(bulk.error) : undefined}
        onSave={save}
        onRemove={
          single
            ? () => {
                removeDates([single.date]);
              }
            : undefined
        }
        onClose={() => {
          setEditing([]);
        }}
      />
    </div>
  );
}
