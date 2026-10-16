import { useQuery } from '@tanstack/react-query';
import { CalendarOff, Clock } from 'lucide-react';
import * as React from 'react';

import type { Me } from '@scheduler/shared';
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
  Label,
  Switch,
  toast,
} from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { formatSlotTime, parseZone } from '../../../lib/time.ts';
import { schedulesQueryOptions, useDeleteOverrides } from '../../availability/api/schedules.ts';
import {
  calendarTodayQuery,
  useDeleteBlock,
  usePause,
  useQuickBlock,
} from '../../owner-calendar/api/calendar.ts';

const failed = (error: unknown) => {
  toast.error(formErrorMessage(error));
};

/**
 * Phase 9 M9: pause everything (with a confirm), close tomorrow, or block what is left of today.
 * Each says what happened and offers Undo.
 */
export function QuickToggles({ me }: { me: Me }) {
  const today = useQuery(calendarTodayQuery);
  const schedules = useQuery(schedulesQueryOptions);
  const defaultSchedule = schedules.data?.find((schedule) => schedule.isDefault);
  const pause = usePause();
  const quickBlock = useQuickBlock();
  const deleteBlock = useDeleteBlock();
  const deleteOverrides = useDeleteOverrides(defaultSchedule?.id ?? '');
  const [confirming, setConfirming] = React.useState(false);
  // While a change is in flight the switch shows where it is going.
  const stored = today.data === undefined ? false : today.data.pausedAt !== null;
  const paused = pause.isPending ? pause.variables : stored;

  const setPaused = (next: boolean) => {
    pause.mutate(next, {
      onSuccess: () => {
        toast.success(next ? 'Bookings paused' : 'Bookings resumed', {
          action: {
            label: 'Undo',
            onClick: () => {
              pause.mutate(!next, { onError: failed });
            },
          },
        });
      },
      onError: failed,
    });
  };

  const blockTomorrow = () => {
    quickBlock.mutate('block-tomorrow', {
      onSuccess: (result) => {
        if (!result.created) {
          toast.info('Tomorrow already has its own hours or is closed: nothing changed.');
          return;
        }
        const date = result.date;
        toast.success('Tomorrow is blocked', {
          ...(date === undefined || defaultSchedule === undefined
            ? {}
            : {
                action: {
                  label: 'Undo',
                  onClick: () => {
                    deleteOverrides.mutate([date], { onError: failed });
                  },
                },
              }),
        });
      },
      onError: failed,
    });
  };

  const blockRestOfToday = () => {
    quickBlock.mutate('block-rest-of-today', {
      onSuccess: (result) => {
        const block = result.block;
        if (!result.created || block === undefined) {
          toast.info('No working hours left today: nothing to block.');
          return;
        }
        const until = formatSlotTime(
          block.endUtc,
          parseZone(me.timeZone),
          me.timeFormat === 'H12',
          me.locale,
        );
        toast.success(`Blocked until ${until}`, {
          action: {
            label: 'Undo',
            onClick: () => {
              deleteBlock.mutate(block.externalEventId, { onError: failed });
            },
          },
        });
      },
      onError: failed,
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Quick toggles</CardTitle>
        <CardDescription>Take time off your booking page in one click.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="pause-bookings">Pause all bookings</Label>
            <p className="text-sm text-muted-foreground">
              {paused ? 'Nobody can book you until you resume.' : 'Your booking page is open.'}
            </p>
          </div>
          <Switch
            id="pause-bookings"
            checked={paused}
            disabled={today.isPending || pause.isPending}
            onCheckedChange={(next) => {
              if (next) setConfirming(true);
              else setPaused(false);
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={quickBlock.isPending} onClick={blockTomorrow}>
            <CalendarOff className="h-4 w-4" aria-hidden="true" />
            Block tomorrow
          </Button>
          <Button variant="outline" disabled={quickBlock.isPending} onClick={blockRestOfToday}>
            <Clock className="h-4 w-4" aria-hidden="true" />
            Block rest of today
          </Button>
        </div>
      </CardContent>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause all bookings?</AlertDialogTitle>
            <AlertDialogDescription>
              Your booking pages offer no times until you resume. Existing bookings stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep open</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setPaused(true);
              }}
            >
              Pause bookings
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
