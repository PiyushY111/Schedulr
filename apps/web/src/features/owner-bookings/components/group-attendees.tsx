import * as React from 'react';

import type { BookingDetail } from '@scheduler/shared';
import { Badge, Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { CancelDialog } from '../../manage/components/cancel-dialog.tsx';
import { useCancelAttendee } from '../api/queries.ts';
import { answerText, isActive } from '../lib.ts';

import { RequestDecision } from './request-decision.tsx';

type Attendee = BookingDetail['attendees'][number];

const LEFT_LABELS: Partial<Record<Attendee['status'], string>> = {
  CANCELLED: 'Cancelled',
  DECLINED: 'Declined',
  EXPIRED: 'Expired',
};

/**
 * Phase 12: a group session's people — who holds a seat (with their answers) and who gave theirs
 * up. The owner can give any active seat back; the attendee gets an email.
 */
export function GroupAttendees({ booking }: { booking: BookingDetail }) {
  const [cancelling, setCancelling] = React.useState<Attendee | null>(null);
  const cancel = useCancelAttendee(booking.uid);
  if (booking.seats === null) return null;
  const holdsSeat = (status: Attendee['status']) => status === 'CONFIRMED' || status === 'PENDING';
  const seated = booking.attendees.filter((attendee) => holdsSeat(attendee.status));
  const left = booking.attendees.filter((attendee) => !holdsSeat(attendee.status));
  const canCancel = isActive(booking.status);

  return (
    <section aria-labelledby="group-attendees" className="space-y-3">
      <h3 id="group-attendees" className="text-base font-bold tracking-tight">
        Attendees{' '}
        <span className="font-normal text-muted-foreground">
          · {booking.seats.taken} / {booking.seats.limit} seats
        </span>
      </h3>
      <ul className="divide-y rounded-lg border bg-background text-sm">
        {seated.map((attendee) => {
          const answers = booking.answers.filter((answer) => answer.attendeeId === attendee.id);
          return (
            <li key={attendee.id} className="space-y-1 p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{attendee.name}</p>
                  <p className="break-all text-muted-foreground">{attendee.email}</p>
                </div>
                {attendee.status === 'PENDING' ? (
                  <span className="flex flex-col items-end gap-1">
                    <Badge variant="outline">Waiting for you</Badge>
                    <RequestDecision
                      compact
                      uid={booking.uid}
                      name={attendee.name}
                      attendeeId={attendee.id}
                      expiresAt={null}
                    />
                  </span>
                ) : (
                  canCancel && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => {
                        setCancelling(attendee);
                      }}
                    >
                      Cancel seat
                    </Button>
                  )
                )}
              </div>
              {answers.length > 0 && (
                <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 pt-1">
                  {answers.map((answer) => (
                    <React.Fragment key={answer.label}>
                      <dt className="text-muted-foreground">{answer.label}</dt>
                      <dd className="whitespace-pre-line break-words">
                        {answerText(answer.value)}
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
        {seated.length === 0 && <li className="p-3 text-muted-foreground">Nobody has a seat.</li>}
      </ul>
      {left.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium text-muted-foreground">No longer coming</p>
          <ul className="space-y-1 text-sm">
            {left.map((attendee) => (
              <li key={attendee.id} className="flex items-center gap-2">
                <span className="truncate">{attendee.name}</span>
                <Badge variant="outline">{LEFT_LABELS[attendee.status] ?? 'Cancelled'}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      <CancelDialog
        open={cancelling !== null}
        title={`Cancel ${cancelling?.name ?? 'this person'}'s seat?`}
        description="They get an email with your reason. Everyone else keeps their seat; the last seat ends the session."
        pending={cancel.isPending}
        error={cancel.error ? formErrorMessage(cancel.error) : undefined}
        onOpenChange={(open) => {
          if (!open) {
            setCancelling(null);
            cancel.reset();
          }
        }}
        onConfirm={(reason) => {
          if (cancelling === null) return;
          cancel.mutate(
            { attendeeId: cancelling.id, ...(reason === undefined ? {} : { reason }) },
            {
              onSuccess: () => {
                setCancelling(null);
                toast.success('Seat cancelled. They have been told.');
              },
            },
          );
        }}
      />
    </section>
  );
}
