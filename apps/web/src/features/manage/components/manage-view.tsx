import { CalendarDays, MapPin, User } from 'lucide-react';
import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import type { ManageView as ManageViewData } from '@scheduler/shared';
import { Badge, Button, Card, CardContent, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { parseZone } from '../../../lib/time.ts';
import { usePreferredTimeFormat } from '../../booking/hooks/use-time-format.ts';
import { browserLocale, zoneWithOffset } from '../../booking/lib/format.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { useCancelBooking } from '../api.ts';
import { POLICY_REASONS } from '../policy.ts';

import { CancelDialog } from './cancel-dialog.tsx';
import { RescheduleFlow } from './reschedule-flow.tsx';
import { SeriesPanel } from './series-panel.tsx';

const RESCHEDULE_PARAM = 'reschedule';

function StatusNote({ view }: { view: ManageViewData }) {
  if (view.status === 'CANCELLED') {
    return (
      <div className="space-y-1">
        <p className="font-medium">This booking is cancelled.</p>
        {view.cancelReason && (
          <p className="whitespace-pre-line text-sm text-muted-foreground">
            Reason: {view.cancelReason}
          </p>
        )}
        {view.bookAgainPath !== null && (
          <Link
            to={view.bookAgainPath}
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Book a new time
          </Link>
        )}
      </div>
    );
  }
  if (view.status === 'RESCHEDULED') {
    return (
      <p className="font-medium">
        This booking was moved to a new time. The email about it has the new link.
      </p>
    );
  }
  return null;
}

/** The invitee's booking from their private link: details, reschedule, cancel. */
export function ManageBooking({ token, view }: { token: string; view: ManageViewData }) {
  const [params, setParams] = useSearchParams();
  const [format] = usePreferredTimeFormat();
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const cancel = useCancelBooking(token);
  const locale = browserLocale();
  const zone = parseZone(view.timeZone);
  const when = describeWhen(view.startUtc, view.endUtc, zone, format === '12', locale);
  const rescheduling = params.get(RESCHEDULE_PARAM) === '1' && view.canReschedule;
  const active = view.status === 'CONFIRMED' || view.status === 'PENDING';

  const setRescheduling = (on: boolean) => {
    setParams(on ? { [RESCHEDULE_PARAM]: '1' } : {}, { replace: true });
  };

  return (
    <Card className="shadow-lg">
      <CardContent className="space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{view.title}</h1>
          {!active && (
            <Badge variant="secondary">
              {view.status === 'CANCELLED' ? 'Cancelled' : 'Rescheduled'}
            </Badge>
          )}
        </div>
        <ul className="space-y-2 text-sm">
          <li className="flex items-center gap-2">
            <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {view.hostName}
          </li>
          <li className="flex items-start gap-2">
            <CalendarDays className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span className={view.status === 'CANCELLED' ? 'line-through' : undefined}>
              {when.day}, {when.time}
              <span className="block text-muted-foreground">{zoneWithOffset(zone)}</span>
            </span>
          </li>
          <li className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {view.location.label}
          </li>
        </ul>
        <StatusNote view={view} />
        {view.series !== null && !rescheduling && (
          <SeriesPanel
            token={token}
            series={view.series}
            uid={view.uid}
            zone={zone}
            hour12={format === '12'}
            locale={locale}
          />
        )}
        {active && !rescheduling && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Button
                type="button"
                className="w-full"
                disabled={!view.canReschedule}
                aria-describedby={view.rescheduleBlockedBy ? 'reschedule-blocked' : undefined}
                onClick={() => {
                  setRescheduling(true);
                }}
              >
                Reschedule
              </Button>
              {view.rescheduleBlockedBy && (
                <p id="reschedule-blocked" className="text-xs text-muted-foreground">
                  {POLICY_REASONS[view.rescheduleBlockedBy]}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={!view.canCancel}
                aria-describedby={view.cancelBlockedBy ? 'cancel-blocked' : undefined}
                onClick={() => {
                  setCancelOpen(true);
                }}
              >
                Cancel
              </Button>
              {view.cancelBlockedBy && (
                <p id="cancel-blocked" className="text-xs text-muted-foreground">
                  {POLICY_REASONS[view.cancelBlockedBy]}
                </p>
              )}
            </div>
          </div>
        )}
        {rescheduling && (
          <RescheduleFlow
            token={token}
            view={view}
            onCancel={() => {
              setRescheduling(false);
            }}
          />
        )}
        <CancelDialog
          open={cancelOpen}
          pending={cancel.isPending}
          error={cancel.error ? formErrorMessage(cancel.error) : undefined}
          onOpenChange={(open) => {
            setCancelOpen(open);
            if (!open) cancel.reset();
          }}
          onConfirm={(reason) => {
            cancel.mutate(reason === undefined ? {} : { reason }, {
              onSuccess: () => {
                setCancelOpen(false);
                toast.success('Your booking is cancelled.');
              },
            });
          }}
        />
      </CardContent>
    </Card>
  );
}
