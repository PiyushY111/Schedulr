import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import type { BookingDetail } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { eventHostsQueryOptions } from '../../event-types/api/event-hosts.ts';
import { useReassignBooking } from '../api/queries.ts';

const NEXT = 'next';

/** Phase 13 M3: who hosts the booking; a round-robin one can move to another host. */
export function HostRow({ booking }: { booking: BookingDetail }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <dt className="text-muted-foreground">Host</dt>
      <dd className="flex flex-wrap items-center gap-2">
        {booking.host.name}
        {booking.reassignable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setOpen(true);
            }}
          >
            Reassign
          </Button>
        )}
      </dd>
      {booking.reassignable && open && (
        <ReassignDialog
          booking={booking}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function ReassignDialog({ booking, onClose }: { booking: BookingDetail; onClose: () => void }) {
  const hosts = useQuery(eventHostsQueryOptions(booking.eventTypeId));
  const reassign = useReassignBooking(booking.uid);
  const [choice, setChoice] = React.useState<string>(NEXT);
  const others = (hosts.data?.hosts ?? []).filter(
    (host) => host.active && host.userId !== booking.host.userId,
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reassign booking</DialogTitle>
          <DialogDescription>
            The meeting moves to the new host&apos;s calendar. The invitee and both hosts are told.
          </DialogDescription>
        </DialogHeader>
        <FormAlert message={reassign.isError ? formErrorMessage(reassign.error) : undefined} />
        <fieldset className="space-y-2">
          <legend className="sr-only">New host</legend>
          {[{ userId: NEXT, name: 'Next host by round robin' }, ...others].map((host) => (
            <label key={host.userId} className="flex cursor-pointer items-center gap-3 text-sm">
              <input
                type="radio"
                name="reassign-host"
                value={host.userId}
                checked={choice === host.userId}
                onChange={() => {
                  setChoice(host.userId);
                }}
              />
              {host.name}
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={reassign.isPending}
            onClick={() => {
              reassign.mutate(choice === NEXT ? undefined : choice, {
                onSuccess: (detail) => {
                  toast.success(`Now hosted by ${detail.host.name}`);
                  onClose();
                },
              });
            }}
          >
            {reassign.isPending ? 'Reassigning…' : 'Reassign'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
