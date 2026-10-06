import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2, TreePalm } from 'lucide-react';
import * as React from 'react';

import { todayIn } from '@scheduler/shared';
import type { Me, VacationView } from '@scheduler/shared';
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { useDeleteVacation, vacationsQueryOptions } from '../api/vacations.ts';

import { VacationDialog } from './vacation-dialog.tsx';

const span = (vacation: VacationView, locale: string) =>
  vacation.startDate === vacation.endDate
    ? longDate(vacation.startDate, locale)
    : `${longDate(vacation.startDate, locale)} – ${longDate(vacation.endDate, locale)}`;

/**
 * Phase 9 M8: current and upcoming vacations (on the Availability page and the dashboard), with
 * "Add vacation" and delete-with-confirm. Dates are owner-local and never go through `Date`.
 */
export function VacationCard({ me }: { me: Me }) {
  const vacations = useQuery(vacationsQueryOptions);
  const remove = useDeleteVacation();
  const [adding, setAdding] = React.useState(false);
  const [deleting, setDeleting] = React.useState<VacationView | null>(null);
  const today = todayIn(me.timeZone);
  const upcoming = (vacations.data ?? []).filter((vacation) => vacation.endDate >= today);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <TreePalm className="h-4 w-4" aria-hidden="true" />
            Vacations
          </CardTitle>
          <CardDescription>Time off hides every slot and shows a note to invitees.</CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setAdding(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add vacation
        </Button>
      </CardHeader>
      <CardContent>
        {vacations.isPending ? (
          <Skeleton className="h-12 w-full" aria-label="Loading vacations" />
        ) : vacations.isError ? (
          <FormAlert message={formErrorMessage(vacations.error)} />
        ) : upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">No vacation planned.</p>
        ) : (
          <ul className="divide-y">
            {upcoming.map((vacation) => {
              const current = vacation.startDate <= today;
              return (
                <li key={vacation.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      {span(vacation, me.locale)}
                      {current && (
                        <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                          Now
                        </span>
                      )}
                    </p>
                    {vacation.message && (
                      <p className="whitespace-pre-line text-sm text-muted-foreground">
                        {vacation.message}
                      </p>
                    )}
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete vacation ${span(vacation, me.locale)}`}
                    onClick={() => {
                      setDeleting(vacation);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <VacationDialog
        open={adding}
        onOpenChange={setAdding}
        today={today}
        timeZone={me.timeZone}
        locale={me.locale}
        hour12={me.timeFormat === 'H12'}
      />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this vacation?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting === null ? '' : span(deleting, me.locale)} will be bookable again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting === null) return;
                remove.mutate(deleting.id, {
                  onSuccess: () => {
                    toast.success('Vacation deleted');
                  },
                  onError: (error) => {
                    toast.error(formErrorMessage(error));
                  },
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
