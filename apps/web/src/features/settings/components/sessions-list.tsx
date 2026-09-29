import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { deviceLabel } from '../../../lib/user-agent.ts';
import { sessionsQueryOptions, useRevokeOtherSessions, useRevokeSession } from '../api.ts';
import type { SessionView } from '../api.ts';

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

function lastActive(iso: string): string {
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

function SessionRow({ session }: { session: SessionView }) {
  const revoke = useRevokeSession();
  const label = deviceLabel(session.userAgent);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 font-medium">
          {label}
          {session.current && <Badge variant="success">This device</Badge>}
        </p>
        <p className="text-sm text-muted-foreground">
          {session.ipPrefix ?? 'Unknown network'} · Last active {lastActive(session.lastSeenAt)}
        </p>
      </div>
      {!session.current && (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Log out ${label}`}
          disabled={revoke.isPending}
          onClick={() => {
            revoke.mutate(session.id, {
              onError: (error) => toast.error(formErrorMessage(error)),
            });
          }}
        >
          Log out
        </Button>
      )}
    </li>
  );
}

export function SessionsList() {
  const { data: sessions, isPending, isError, error } = useQuery(sessionsQueryOptions);
  const revokeOthers = useRevokeOtherSessions();
  const [confirming, setConfirming] = useState(false);

  if (isPending) return <Skeleton className="h-24 w-full" />;
  if (isError) return <p role="alert">{formErrorMessage(error)}</p>;

  const others = sessions.filter((session) => !session.current).length;
  return (
    <div className="space-y-4">
      <ul aria-label="Signed-in devices" className="divide-y">
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} />
        ))}
      </ul>
      {/* Always mounted (disabled when alone): unmounting it would drop keyboard focus. */}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogTrigger asChild>
          <Button variant="outline" disabled={others === 0}>
            Log out other devices
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log out other devices?</DialogTitle>
            <DialogDescription>
              Every browser except this one will need to sign in again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={revokeOthers.isPending}
              onClick={() => {
                revokeOthers.mutate(undefined, {
                  onSuccess: ({ revoked }) => {
                    setConfirming(false);
                    toast.success(
                      `Logged out ${String(revoked)} other device${revoked === 1 ? '' : 's'}`,
                    );
                  },
                  onError: (mutationError) => toast.error(formErrorMessage(mutationError)),
                });
              }}
            >
              Log them out
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
