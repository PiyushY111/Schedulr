import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from '@scheduler/ui';

import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDeleteAccount } from '../api.ts';

function upcomingCount(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== 'ACCOUNT_HAS_UPCOMING_BOOKINGS') return null;
  const upcoming = (error.details as { upcoming?: unknown } | undefined)?.upcoming;
  return typeof upcoming === 'number' ? upcoming : 0;
}

function DeleteError({ error }: { error: unknown }) {
  const upcoming = upcomingCount(error);
  if (upcoming === null) return <Alert variant="destructive">{formErrorMessage(error)}</Alert>;
  return (
    <Alert variant="warning">
      You have {upcoming} upcoming {upcoming === 1 ? 'booking' : 'bookings'}. Cancel{' '}
      {upcoming === 1 ? 'it' : 'them'} first so your invitees are told.{' '}
      <Link to="/app/bookings" className="font-medium underline underline-offset-4">
        Open bookings
      </Link>
    </Alert>
  );
}

/** Multi-user (2026-10-16): the danger zone of Settings → Security. */
export function DeleteAccountDialog({ username }: { username: string }) {
  const [typed, setTyped] = useState('');
  const navigate = useNavigate();
  const remove = useDeleteAccount();
  const confirmed = typed.trim().toLowerCase() === username.toLowerCase();

  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) return;
        setTyped('');
        remove.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="destructive">Delete account…</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            Your booking page, event types, availability, past bookings and calendar connections are
            deleted for good. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <form
          id="delete-account"
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!confirmed) return;
            remove.mutate(
              { username: typed.trim() },
              {
                onSuccess: () => {
                  void navigate('/', { replace: true });
                },
              },
            );
          }}
        >
          <Label htmlFor="delete-account-username">Type {username} to confirm</Label>
          <Input
            id="delete-account-username"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </form>
        {remove.isError && <DeleteError error={remove.error} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep my account</Button>
          </DialogClose>
          <Button
            type="submit"
            form="delete-account"
            variant="destructive"
            disabled={!confirmed || remove.isPending}
          >
            {remove.isPending ? 'Deleting…' : 'Delete account'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
