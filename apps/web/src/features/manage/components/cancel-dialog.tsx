import * as React from 'react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Label,
  Textarea,
} from '@scheduler/ui';

interface CancelDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  pending: boolean;
  error: string | undefined;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string | undefined) => void;
  /** Phase 12 M2: the same dialog declines a request ("Decline" / "Keep it waiting"). */
  confirmLabel?: string;
  busyLabel?: string;
  keepLabel?: string;
}

const REASON_MAX = 1000;

/** Confirm a cancellation, with an optional reason (sent to the other side). */
export function CancelDialog({
  open,
  title = 'Cancel this booking?',
  description = 'The host is told straight away and the time becomes free for others.',
  pending,
  error,
  onOpenChange,
  onConfirm,
  confirmLabel = 'Cancel booking',
  busyLabel = 'Cancelling…',
  keepLabel = 'Keep booking',
}: CancelDialogProps) {
  const [reason, setReason] = React.useState('');
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">
            Reason
            <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id="cancel-reason"
            maxLength={REASON_MAX}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{keepLabel}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => {
              onConfirm(reason.trim() === '' ? undefined : reason.trim());
            }}
          >
            {pending ? busyLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
