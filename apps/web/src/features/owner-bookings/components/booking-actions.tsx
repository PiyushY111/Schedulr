import { MoreHorizontal } from 'lucide-react';
import * as React from 'react';

import { locationSchema } from '@scheduler/shared';
import type { BookingDetail, LocationKind } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Label,
  NativeSelect,
  Textarea,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import {
  LOCATION_LABELS,
  blankLocation,
  compactLocation,
} from '../../event-types/components/location-editor/labels.ts';
import type { EditableLocation } from '../../event-types/components/location-editor/labels.ts';
import { LocationFields } from '../../event-types/components/location-editor/location-fields.tsx';
import {
  useEditLocation,
  useMarkNoShow,
  useRequestReschedule,
  useResendConfirmation,
} from '../api/queries.ts';

/** Every place an owner can move a booking to (asking the invitee only makes sense at booking). */
const KINDS = (Object.keys(LOCATION_LABELS) as LocationKind[]).filter(
  (kind) => kind !== 'ask_invitee',
);

function RequestRescheduleDialog({
  booking,
  open,
  onOpenChange,
}: {
  booking: BookingDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [message, setMessage] = React.useState('');
  const request = useRequestReschedule(booking.uid);
  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = message.trim();
    request.mutate(note === '' ? undefined : note, {
      onSuccess: () => {
        onOpenChange(false);
        toast.success('Request sent. The booking is cancelled and the time is free again.');
      },
    });
  };
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <form onSubmit={submit} className="space-y-4">
          <AlertDialogHeader>
            <AlertDialogTitle>{`Ask ${booking.invitee.name} to pick a new time?`}</AlertDialogTitle>
            <AlertDialogDescription>
              This cancels the booking (and its calendar event) and emails them a link to book again
              with their details filled in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reschedule-note">Note to the invitee (optional)</Label>
            <Textarea
              id="reschedule-note"
              value={message}
              maxLength={1000}
              rows={3}
              onChange={(event) => {
                setMessage(event.target.value);
              }}
            />
          </div>
          <FormAlert message={request.error ? formErrorMessage(request.error) : undefined} />
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Keep the booking</AlertDialogCancel>
            <Button type="submit" disabled={request.isPending}>
              Send request
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function EditLocationDialog({
  booking,
  open,
  onOpenChange,
}: {
  booking: BookingDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [location, setLocation] = React.useState<EditableLocation>(() =>
    blankLocation('in_person'),
  );
  const [notify, setNotify] = React.useState(true);
  const [error, setError] = React.useState<string | undefined>();
  const edit = useEditLocation(booking.uid);
  const parsed = locationSchema.safeParse(compactLocation(location));
  const errorOf = (field: string) =>
    error === undefined
      ? undefined
      : parsed.error?.issues.find((issue) => issue.path[0] === field)?.message;

  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the location');
      return;
    }
    edit.mutate(
      { location: parsed.data, notify },
      {
        onSuccess: () => {
          onOpenChange(false);
          toast.success(
            notify ? 'Location updated. The invitee has been told.' : 'Location updated.',
          );
        },
      },
    );
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <AlertDialogHeader>
            <AlertDialogTitle>Change the location</AlertDialogTitle>
            <AlertDialogDescription>
              The time stays the same. The calendar event is updated either way.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="edit-location-kind">Where</Label>
            <NativeSelect
              id="edit-location-kind"
              value={location.kind}
              onChange={(event) => {
                setError(undefined);
                setLocation(blankLocation(event.target.value as LocationKind));
              }}
            >
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {LOCATION_LABELS[kind]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <LocationFields index={0} location={location} errorOf={errorOf} onChange={setLocation} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={notify}
              onChange={(event) => {
                setNotify(event.target.checked);
              }}
            />
            Email the invitee (and guests) about the change
          </label>
          <FormAlert message={edit.error ? formErrorMessage(edit.error) : error} />
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <Button type="submit" disabled={edit.isPending}>
              Save location
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const resendError = (error: unknown) =>
  error instanceof ApiError && error.status === 429
    ? 'The confirmation was resent too often. Try again in an hour.'
    : formErrorMessage(error);

/** Phase 10 M3: the drawer's "Booking actions" menu for an upcoming, confirmed booking. */
export function BookingActionsMenu({ booking }: { booking: BookingDetail }) {
  const [dialog, setDialog] = React.useState<'reschedule' | 'location' | null>(null);
  const resend = useResendConfirmation(booking.uid);
  const upcoming = booking.status === 'CONFIRMED' && fromIsoUtc(booking.startUtc) > now();
  const live = booking.status === 'CONFIRMED' && fromIsoUtc(booking.endUtc) > now();
  // Phase 12: a group session is moved or re-sent per attendee, never for everyone at once.
  const group = booking.seats !== null;
  if (!live) return null;

  const resendTo = (audience: 'invitee' | 'owner') => {
    resend.mutate(audience, {
      onSuccess: () => {
        toast.success(audience === 'owner' ? 'Sent to you again.' : 'Confirmation sent again.');
      },
      onError: (error) => {
        toast.error(resendError(error));
      },
    });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" aria-label="Booking actions">
            <MoreHorizontal aria-hidden className="mr-1 size-4" />
            Actions
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {upcoming && !group && (
            <DropdownMenuItem
              onSelect={() => {
                setDialog('reschedule');
              }}
            >
              Request reschedule
            </DropdownMenuItem>
          )}
          {/* Phase 13 M5: a series' dates share one calendar event, and so one place. */}
          {booking.series === null && (
            <DropdownMenuItem
              onSelect={() => {
                setDialog('location');
              }}
            >
              Edit location
            </DropdownMenuItem>
          )}
          {!group && (
            <DropdownMenuItem
              onSelect={() => {
                resendTo('invitee');
              }}
            >
              Resend confirmation to the invitee
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              resendTo('owner');
            }}
          >
            Resend confirmation to me
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {resend.isError && (
        <p role="status" className="text-sm text-destructive">
          {resendError(resend.error)}
        </p>
      )}
      <RequestRescheduleDialog
        booking={booking}
        open={dialog === 'reschedule'}
        onOpenChange={(open) => {
          setDialog(open ? 'reschedule' : null);
        }}
      />
      <EditLocationDialog
        booking={booking}
        open={dialog === 'location'}
        onOpenChange={(open) => {
          setDialog(open ? 'location' : null);
        }}
      />
    </>
  );
}

/** Phase 10 M3: after the start, mark (or unmark) each attendee who did not come. */
export function Attendance({ booking }: { booking: BookingDetail }) {
  const mark = useMarkNoShow(booking.uid);
  if (booking.status !== 'CONFIRMED' || fromIsoUtc(booking.startUtc) > now()) return null;
  // Phase 12: only the people who kept their seat can be marked.
  const present = booking.attendees.filter((attendee) => attendee.status !== 'CANCELLED');
  return (
    <section aria-labelledby="attendance-heading" className="space-y-2">
      <h3 id="attendance-heading" className="text-base font-bold tracking-tight">
        Attendance
      </h3>
      <ul className="space-y-1">
        {present.map((attendee) => (
          <li key={attendee.id} className="flex items-center gap-2 text-sm">
            <Button
              type="button"
              size="sm"
              variant={attendee.noShow ? 'secondary' : 'ghost'}
              disabled={mark.isPending}
              onClick={() => {
                mark.mutate({ attendeeId: attendee.id, noShow: !attendee.noShow });
              }}
            >
              {attendee.noShow
                ? `${attendee.name} came after all`
                : `Mark ${attendee.name} as a no-show`}
            </Button>
            {attendee.noShow && <Badge variant="outline">No-show</Badge>}
          </li>
        ))}
      </ul>
      {mark.isError && <FormAlert message={formErrorMessage(mark.error)} />}
    </section>
  );
}
