import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { todayIn } from '@scheduler/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import {
  scheduleQueryOptions,
  schedulesQueryOptions,
} from '../../../features/availability/api/schedules.ts';
import { OverridesPanel } from '../../../features/availability/components/overrides-panel.tsx';
import { ScheduleHeader } from '../../../features/availability/components/schedule-header.tsx';
import { WeeklyEditor } from '../../../features/availability/components/weekly-editor.tsx';
import { orderedWeekdays } from '../../../features/availability/lib/rules-form.ts';
import { HolidayImportDialog } from '../../../features/holidays/components/holiday-import-dialog.tsx';
import { VacationCard } from '../../../features/vacations/components/vacation-card.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

export function SchedulePage() {
  const { scheduleId = '' } = useParams();
  const schedule = useQuery(scheduleQueryOptions(scheduleId));
  const schedules = useQuery(schedulesQueryOptions);
  const { data: me } = useQuery(meQueryOptions);

  const heading = <h1 className="text-3xl font-bold tracking-tight">Availability</h1>;
  if (schedule.isError || schedules.isError) {
    const error = schedule.error ?? schedules.error;
    return (
      <div className="space-y-4">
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
      <div className="space-y-4" aria-busy="true" aria-label="Loading schedule">
        {heading}
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const data = schedule.data;
  const locale = me.locale;
  const format = me.timeFormat;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {heading}
        <Link
          to="/app/availability/preview"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Preview slots
        </Link>
      </div>
      <ScheduleHeader
        key={`${data.id}-${data.updatedAt}`}
        schedule={data}
        schedules={schedules.data}
      />
      <Card>
        <CardHeader>
          <CardTitle>Weekly hours</CardTitle>
          <CardDescription>Times are in {data.timeZone}.</CardDescription>
        </CardHeader>
        <CardContent>
          <WeeklyEditor
            key={data.id}
            scheduleId={data.id}
            rules={data.rules}
            weekdays={orderedWeekdays(me.weekStart)}
            format={format}
            locale={locale}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="space-y-1.5">
            <CardTitle>Date overrides</CardTitle>
            <CardDescription>
              Pick dates to make them unavailable or give them other hours.
            </CardDescription>
          </div>
          {/* Holidays are imported onto the default schedule (Phase 9 M6). */}
          {data.isDefault && <HolidayImportDialog timeZone={me.timeZone} locale={locale} />}
        </CardHeader>
        <CardContent>
          <OverridesPanel
            key={data.id}
            scheduleId={data.id}
            today={todayIn(data.timeZone)}
            weekStart={me.weekStart}
            format={format}
            locale={locale}
          />
        </CardContent>
      </Card>
      <VacationCard me={me} />
    </div>
  );
}
