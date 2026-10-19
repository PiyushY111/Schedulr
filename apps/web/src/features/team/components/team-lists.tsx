import * as React from 'react';

import type { TeamInvite, TeamMember } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Avatar,
  Badge,
  Button,
  toast,
} from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import {
  fetchMemberBookings,
  useReassignAll,
  useRemoveCoHost,
  useResendInvite,
  useRevokeInvite,
} from '../api.ts';
import type { HostedBooking } from '../api.ts';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatDate = (iso: string) => dateFormat.format(fromIsoUtc(iso));

/** Phase 13 M3: what a removed co-host still hosts, and "Reassign all" for round robin. */
function LeftBehind({
  member,
  bookings,
  onDone,
}: {
  member: TeamMember;
  bookings: HostedBooking[];
  onDone: () => void;
}) {
  const reassignAll = useReassignAll();
  const roundRobin = bookings.filter((booking) => booking.roundRobin).length;
  return (
    <section
      aria-label={`Upcoming bookings of ${member.name}`}
      className="mt-4 space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
    >
      <p>
        {`${member.name} still hosts ${String(bookings.length)} upcoming booking${bookings.length === 1 ? '' : 's'}.`}
        {roundRobin < bookings.length &&
          ' Bookings that are not round robin need you: open them in Bookings.'}
      </p>
      <ul className="list-disc pl-5">
        {bookings.map((booking) => (
          <li key={booking.uid}>
            {booking.title} · {formatDate(booking.start)}
          </li>
        ))}
      </ul>
      {roundRobin > 0 && (
        <Button
          type="button"
          size="sm"
          disabled={reassignAll.isPending}
          onClick={() => {
            reassignAll.mutate(member.id, {
              onSuccess: ({ reassigned, failed }) => {
                toast.success(
                  `Reassigned ${String(reassigned.length)}${failed.length > 0 ? `; ${String(failed.length)} had no free host` : ''}`,
                );
                onDone();
              },
              onError: (error) => toast.error(formErrorMessage(error)),
            });
          }}
        >
          Reassign all
        </Button>
      )}
    </section>
  );
}

export function MembersList({ members }: { members: TeamMember[] }) {
  const remove = useRemoveCoHost();
  const [removing, setRemoving] = React.useState<TeamMember | undefined>();
  const [leftBehind, setLeftBehind] = React.useState<
    { member: TeamMember; bookings: HostedBooking[] } | undefined
  >();

  return (
    <>
      <ul className="divide-y rounded-xl border">
        {members.map((member) => (
          <li key={member.id} className="flex items-center gap-3 p-3">
            <Avatar
              src={member.avatarUrl}
              name={member.name}
              decorative
              className="h-9 w-9 text-sm"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{member.name}</p>
              <p className="truncate text-xs text-muted-foreground">{member.email}</p>
            </div>
            {member.role === 'OWNER' ? (
              <Badge variant="secondary">Owner</Badge>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${member.name}`}
                onClick={() => {
                  setRemoving(member);
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <AlertDialog
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              They are signed out everywhere and can no longer sign in. Their calendars are
              disconnected; meetings they already hosted stay in your history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing === undefined) return;
                const member = removing;
                remove.mutate(member.id, {
                  onSuccess: () => {
                    toast.success(`${member.name} was removed`);
                    // Best effort: the list is a convenience; the bookings page has them too.
                    void fetchMemberBookings(member.id)
                      .then((bookings) => {
                        if (bookings.length > 0) setLeftBehind({ member, bookings });
                      })
                      .catch(() => undefined);
                  },
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {leftBehind !== undefined && (
        <LeftBehind
          member={leftBehind.member}
          bookings={leftBehind.bookings}
          onDone={() => {
            setLeftBehind(undefined);
          }}
        />
      )}
    </>
  );
}

export function InvitesList({ invites }: { invites: TeamInvite[] }) {
  const resend = useResendInvite();
  const revoke = useRevokeInvite();
  if (invites.length === 0) {
    return <p className="text-sm text-muted-foreground">No open invites.</p>;
  }

  return (
    <ul className="divide-y rounded-xl border">
      {invites.map((invite) => (
        <li key={invite.id} className="flex flex-wrap items-center gap-3 p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{invite.name ?? invite.email}</p>
            <p className="truncate text-xs text-muted-foreground">
              {invite.name === null ? null : `${invite.email} · `}
              {invite.expired ? 'Expired' : `Expires ${formatDate(invite.expiresAt)}`}
            </p>
          </div>
          {invite.expired && <Badge variant="destructive">Expired</Badge>}
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={resend.isPending}
              aria-label={`Resend invite to ${invite.email}`}
              onClick={() => {
                resend.mutate(invite.id, {
                  onSuccess: () => toast.success(`New invite sent to ${invite.email}`),
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Resend
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={revoke.isPending}
              aria-label={`Revoke invite to ${invite.email}`}
              onClick={() => {
                revoke.mutate(invite.id, {
                  onSuccess: () => toast.success('Invite revoked'),
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Revoke
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
