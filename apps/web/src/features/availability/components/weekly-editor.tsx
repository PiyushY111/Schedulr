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
import { fromWeekForm, toWeekForm, weekdayName, weekIssues } from '../lib/rules-form.ts';
import type { DayForm, TimeFormat, WeekForm } from '../lib/rules-form.ts';

import { DayRow } from './day-row.tsx';
import { WeekPreview } from './week-preview.tsx';

interface WeeklyEditorProps {
  scheduleId: string;
  rules: WeeklyRule[];
  weekdays: readonly number[];
  format: TimeFormat;
  locale: string;
}

interface PendingCopy {
  from: number;
  targets: number[];
}

const sameDay = (a: DayForm | undefined, b: DayForm | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Weekly hours grouped by day; saved as one `PUT /rules`, whose normalised answer replaces the form. */
export function WeeklyEditor({ scheduleId, rules, weekdays, format, locale }: WeeklyEditorProps) {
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
    <div className="space-y-6">
      <FormAlert message={replace.isError ? formErrorMessage(replace.error) : undefined} />
      <div>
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
      <div className="flex items-center justify-end gap-3">
        {dirty && <p className="text-sm text-muted-foreground">Unsaved changes</p>}
        <Button type="button" disabled={hasIssues || replace.isPending} onClick={save}>
          Save hours
        </Button>
      </div>
      <WeekPreview form={form} weekdays={weekdays} format={format} locale={locale} />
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
