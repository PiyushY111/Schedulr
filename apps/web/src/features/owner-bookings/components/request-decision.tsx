import { Hourglass } from 'lucide-react';
import * as React from 'react';

import { Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { CancelDialog } from '../../manage/components/cancel-dialog.tsx';
import { useApproveRequest, useDeclineRequest } from '../api/queries.ts';

import { expiresIn } from './expires-in.ts';

interface RequestDecisionProps {
  uid: string;
  /** Who asked (for the dialog and the toasts). */
  name: string;
  expiresAt: string | null;
  /** A group attendee's request; absent for a one-on-one request. */
  attendeeId?: string | undefined;
  compact?: boolean;
}

/** Phase 12 M2: approve or decline one request (with an optional note for a decline). */
export function RequestDecision({
  uid,
  name,
  expiresAt,
  attendeeId,
  compact,
}: RequestDecisionProps) {
  const [declining, setDeclining] = React.useState(false);
  const approve = useApproveRequest(uid);
  const decline = useDeclineRequest(uid);
  const target = attendeeId === undefined ? {} : { attendeeId };

  return (
    <div
      className={
        compact ? 'flex items-center gap-2' : 'space-y-3 rounded-lg border bg-accent/40 p-4'
      }
    >
      {!compact && (
        <p className="flex items-center gap-2 text-sm">
          <Hourglass className="h-4 w-4" aria-hidden="true" />
          {name} is waiting for your answer.
          {expiresAt !== null && (
            <span className="text-muted-foreground">{expiresIn(expiresAt)}.</span>
          )}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={approve.isPending}
          aria-label={compact ? `Approve ${name}` : undefined}
          onClick={() => {
            approve.mutate(target, {
              onSuccess: () => toast.success(`Approved. ${name} has been told.`),
              onError: (error) => toast.error(formErrorMessage(error)),
            });
          }}
        >
          Approve
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={compact ? `Decline ${name}` : undefined}
          onClick={() => {
            setDeclining(true);
          }}
        >
          Decline
        </Button>
      </div>
      <CancelDialog
        open={declining}
        title={`Decline the request from ${name}?`}
        description="They get an email with your note, and the time opens up again."
        confirmLabel="Decline"
        busyLabel="Declining…"
        keepLabel="Keep it waiting"
        pending={decline.isPending}
        error={decline.error ? formErrorMessage(decline.error) : undefined}
        onOpenChange={(open) => {
          setDeclining(open);
          if (!open) decline.reset();
        }}
        onConfirm={(reason) => {
          decline.mutate(
            { ...target, ...(reason === undefined ? {} : { reason }) },
            {
              onSuccess: () => {
                setDeclining(false);
                toast.success('Declined. They have been told.');
              },
            },
          );
        }}
      />
    </div>
  );
}
