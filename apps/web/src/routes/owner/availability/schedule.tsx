import { useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { todayIn } from '@scheduler/shared';
import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { PageHeader, SectionHeader } from '../../../components/page-header.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import {
  scheduleQueryOptions,
  schedulesQueryOptions,
} from '../../../features/availability/api/schedules.ts';
import { OverridesPanel } from '../../../features/availability/components/overrides-panel.tsx';
import { ScheduleSettings } from '../../../features/availability/components/schedule-settings.tsx';
import { ScheduleSwitcher } from '../../../features/availability/components/schedule-switcher.tsx';
import { WeeklyEditor } from '../../../features/availability/components/weekly-editor.tsx';
import { orderedWeekdays } from '../../../features/availability/lib/rules-form.ts';
import { HolidayImportDialog } from '../../../features/holidays/components/holiday-import-dialog.tsx';
import { VacationCard } from '../../../features/vacations/components/vacation-card.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

const heading = (
  <PageHeader
    title="Availability"
    description="When people can book you: your weekly hours, the days that are different, and time off."
    actions={
      <Button asChild variant="outline">
        <Link to="/app/availability/preview">
          <Eye aria-hidden="true" />
          Preview slots
        </Link>
      </Button>
    }
  />
);

/** Mirrors the loaded layout: tabs, the hours with their side column, then the exceptions. */
function ScheduleSkeleton() {
  return (
    <div role="status" aria-label="Loading schedule" className="space-y-6">
      <div className="flex gap-2">
        <Skeleton className="h-10 w-40 rounded-lg" />
        <Skeleton className="h-10 w-32 rounded-lg" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-[34rem] w-full rounded-xl" />
        <div className="space-y-6">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/** `/app/availability/:scheduleId`: one schedule's weekly hours, settings and exceptions. */
export function SchedulePage() {
  const { scheduleId = '' } = useParams();
  const schedule = useQuery(scheduleQueryOptions(scheduleId));
  const schedules = useQuery(schedulesQueryOptions);
  const { data: me } = useQuery(meQueryOptions);

  if (schedule.isError || schedules.isError) {
    const error = schedule.error ?? schedules.error;
    return (
      <div>
        {heading}
        <FormAlert
          message={
            error instanceof ApiError && error.status === 404
              ? 'This schedule does not exist.'
              : formErrorMessage(error)
          }
        />
      </div>
    );
  }
  if (schedule.data === undefined || schedules.data === undefined || !me) {
    return (
      <div aria-busy="true">
        {heading}
        <ScheduleSkeleton />
      </div>
    );
  }

  const data = schedule.data;
  const locale = me.locale;
  const format = me.timeFormat;
  return (
    <div>
      {heading}
      <div className="space-y-6">
        <ScheduleSwitcher schedules={schedules.data} current={data} />

        <WeeklyEditor
          key={data.id}
          scheduleId={data.id}
          rules={data.rules}
          weekdays={orderedWeekdays(me.weekStart)}
          format={format}
          locale={locale}
          timeZone={data.timeZone}
          aside={
            <ScheduleSettings
              key={`${data.id}-${data.updatedAt}`}
              schedule={data}
              schedules={schedules.data}
            />
          }
        />
      </div>

      <section aria-labelledby="exceptions-title" className="mt-12 border-t pt-10">
        <SectionHeader
          id="exceptions-title"
          title="Days that are different"
          description="Give single dates other hours, close them, or take time off. These win over your weekly hours."
        />
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section aria-labelledby="overrides-title" className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b p-5 sm:px-6">
              <div className="space-y-1">
                <h3 id="overrides-title" className="text-base font-bold tracking-tight">
                  Date overrides
                </h3>
                <p className="text-sm text-muted-foreground">
                  Pick dates on the calendar, then set their hours or mark them unavailable.
                </p>
              </div>
              {/* Holidays are imported onto the default schedule (Phase 9 M6). */}
              {data.isDefault && <HolidayImportDialog timeZone={me.timeZone} locale={locale} />}
            </div>
            <div className="p-5 sm:p-6">
              <OverridesPanel
                key={data.id}
                scheduleId={data.id}
                today={todayIn(data.timeZone)}
                weekStart={me.weekStart}
                format={format}
                locale={locale}
              />
            </div>
          </section>
          <VacationCard me={me} />
        </div>
      </section>
    </div>
  );
}
