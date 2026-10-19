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
import { useRemoveCoHost, useResendInvite, useRevokeInvite } from '../api.ts';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatDate = (iso: string) => dateFormat.format(fromIsoUtc(iso));

export function MembersList({ members }: { members: TeamMember[] }) {
  const remove = useRemoveCoHost();
  const [removing, setRemoving] = React.useState<TeamMember | undefined>();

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
                remove.mutate(removing.id, {
                  onSuccess: () => toast.success(`${removing.name} was removed`),
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
