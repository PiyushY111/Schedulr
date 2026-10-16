import * as React from 'react';

import type { WeeklyRule } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useReplaceRules } from '../api/schedules.ts';
import {
  durationText,
  fromWeekForm,
  rangeMinutes,
  toWeekForm,
  weekdayName,
  weekIssues,
} from '../lib/rules-form.ts';
import type { DayForm, TimeFormat, WeekForm } from '../lib/rules-form.ts';

import { DayRow } from './day-row.tsx';
import { WeekPreview } from './week-preview.tsx';

interface WeeklyEditorProps {
  scheduleId: string;
  rules: WeeklyRule[];
  weekdays: readonly number[];
  format: TimeFormat;
  locale: string;
  /** The schedule's zone, shown with the hours. */
  timeZone: string;
  /** More cards for the side column, under the week summary. */
  aside?: React.ReactNode;
}

interface PendingCopy {
  from: number;
  targets: number[];
}

const sameDay = (a: DayForm | undefined, b: DayForm | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The week at a glance, kept live while the hours are edited. */
function WeekSummary({
  form,
  weekdays,
  format,
  locale,
}: {
  form: WeekForm;
  weekdays: readonly number[];
  format: TimeFormat;
  locale: string;
}) {
  const open = weekdays.filter((weekday) => form[weekday]?.enabled === true);
  const minutes = open.reduce((sum, weekday) => sum + rangeMinutes(form[weekday]?.ranges ?? []), 0);
  return (
    <section aria-labelledby="week-summary-title" className="rounded-xl border bg-card p-5">
      <h2 id="week-summary-title" className="text-base font-bold tracking-tight">
        Your week
      </h2>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        <div className="app-sage-panel rounded-lg p-3">
          <dt className="text-xs font-semibold text-muted-foreground">Bookable time</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums tracking-tight">
            {durationText(minutes)}
          </dd>
        </div>
        <div className="app-sage-panel rounded-lg p-3">
          <dt className="text-xs font-semibold text-muted-foreground">Days open</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums tracking-tight">
            {`${String(open.length)} of 7`}
          </dd>
        </div>
      </dl>
      <div className="mt-5">
        <WeekPreview form={form} weekdays={weekdays} format={format} locale={locale} />
      </div>
    </section>
  );
}

/** Weekly hours grouped by day; saved as one `PUT /rules`, whose normalised answer replaces the form. */
export function WeeklyEditor({
  scheduleId,
  rules,
  weekdays,
  format,
  locale,
  timeZone,
  aside,
}: WeeklyEditorProps) {
  const [form, setForm] = React.useState<WeekForm>(() => toWeekForm(rules));
  const [pendingCopy, setPendingCopy] = React.useState<PendingCopy | undefined>();
  const replace = useReplaceRules(scheduleId);
  const issues = weekIssues(form);
  const hasIssues = Object.keys(issues).length > 0;
  const dirty =
    JSON.stringify(fromWeekForm(form)) !== JSON.stringify(fromWeekForm(toWeekForm(rules)));
  const nameOf = (weekday: number) => weekdayName(weekday, locale);

  const setDay = (weekday: number, day: DayForm) => {
    setForm((current) => ({ ...current, [weekday]: day }));
  };

  const applyCopy = ({ from, targets }: PendingCopy) => {
    setForm((current) => ({
      ...current,
      ...Object.fromEntries(targets.map((weekday) => [weekday, structuredClone(current[from])])),
    }));
  };

  const requestCopy = (from: number, targets: number[]) => {
    const overwrites = targets.some(
      (weekday) => form[weekday]?.enabled && !sameDay(form[weekday], form[from]),
    );
    if (overwrites) setPendingCopy({ from, targets });
    else applyCopy({ from, targets });
  };

  const save = () => {
    replace.mutate(fromWeekForm(form), {
      onSuccess: (saved) => {
        setForm(toWeekForm(saved));
        toast.success('Hours saved');
      },
    });
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-labelledby="weekly-hours-title" className="rounded-xl border bg-card">
        <div className="space-y-1 border-b px-5 py-5 sm:px-6">
          <h2 id="weekly-hours-title" className="text-xl font-bold tracking-tight">
            Weekly hours
          </h2>
          <p className="text-sm text-muted-foreground">
            The hours you take meetings each week, in {timeZone.replace(/_/g, ' ')}. Turn a day off,
            add a second range for a break, or copy one day to others.
          </p>
        </div>
        {replace.isError && (
          <div className="px-5 pt-4 sm:px-6">
            <FormAlert message={formErrorMessage(replace.error)} />
          </div>
        )}
        <div className="divide-y">
          {weekdays.map((weekday) => {
            const prefix = `${String(weekday)}:`;
            const dayIssues = Object.fromEntries(
              Object.entries(issues)
                .filter(([key]) => key.startsWith(prefix))
                .map(([key, message]) => [Number(key.slice(prefix.length)), message]),
            );
            const day = form[weekday] ?? { enabled: false, ranges: [] };
            return (
              <DayRow
                key={weekday}
                weekday={weekday}
                dayName={nameOf(weekday)}
                day={day}
                format={format}
                issues={dayIssues}
                nameOf={nameOf}
                onChange={(next) => {
                  setDay(weekday, next);
                }}
                onCopy={(targets) => {
                  requestCopy(weekday, targets);
                }}
              />
            );
          })}
        </div>
        <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-card/95 px-5 py-4 backdrop-blur-xs sm:px-6">
          {dirty ? (
            <p
              aria-live="polite"
              className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300"
            >
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
              Unsaved changes
            </p>
          ) : (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              Changes apply to new bookings once saved.
            </p>
          )}
          <Button type="button" disabled={hasIssues || replace.isPending} onClick={save}>
            Save hours
          </Button>
        </div>
      </section>
      <aside
        className="space-y-6 xl:sticky xl:top-24"
        aria-label="Week summary and schedule settings"
      >
        <WeekSummary form={form} weekdays={weekdays} format={format} locale={locale} />
        {aside}
      </aside>
      <AlertDialog
        open={pendingCopy !== undefined}
        onOpenChange={(open) => {
          if (!open) setPendingCopy(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace existing hours?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingCopy
                ? `${pendingCopy.targets
                    .filter((weekday) => form[weekday]?.enabled)
                    .map(nameOf)
                    .join(
                      ', ',
                    )} already have hours. They will get ${nameOf(pendingCopy.from)}'s hours instead.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="default"
              onClick={() => {
                if (pendingCopy) applyCopy(pendingCopy);
                setPendingCopy(undefined);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
