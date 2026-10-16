import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import type { Me } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError, apiClient } from '../../../lib/api-client.ts';
import { env } from '../../../lib/env.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { ME_KEY, meQueryOptions } from '../api.ts';

function reauthErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
    return 'That password is not right.';
  }
  return formErrorMessage(error);
}

/** Google re-auth is a full-page round trip; it comes back to this page with a fresh session. */
function googleReauthHref(): string {
  const next = `${window.location.pathname}${window.location.search}`;
  const query = new URLSearchParams({ intent: 'reauth', next });
  return `${env.VITE_API_URL}/auth/google/start?${query.toString()}`;
}

interface ReauthDialogProps {
  open: boolean;
  onDone: (confirmed: boolean) => void;
}

function ReauthDialog({ open, onDone }: ReauthDialogProps) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery({ ...meQueryOptions, enabled: open });
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string>();
  const [pending, setPending] = React.useState(false);

  const close = (confirmed: boolean) => {
    setPassword('');
    setError(undefined);
    onDone(confirmed);
  };

  const submit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      const { me: fresh } = await apiClient.post<{ me: Me }>('/auth/reauth', { password });
      queryClient.setQueryData(ME_KEY, fresh);
      close(true);
    } catch (caught) {
      setError(reauthErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const usesPassword = me?.hasPassword !== false;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close(false);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm it’s you</DialogTitle>
          <DialogDescription>
            {usesPassword
              ? 'For your security, enter your password to make this change.'
              : 'For your security, sign in with Google again to make this change.'}
          </DialogDescription>
        </DialogHeader>
        {usesPassword ? (
          <form className="space-y-4" onSubmit={(event) => void submit(event)}>
            <FormAlert message={error} />
            <TextField
              id="reauth-password"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  close(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending || password === ''}>
                {pending ? 'Checking…' : 'Confirm'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                close(false);
              }}
            >
              Cancel
            </Button>
            <Button asChild>
              <a href={googleReauthHref()}>Continue with Google</a>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface PendingReauth {
  promise: Promise<boolean>;
  resolve: (confirmed: boolean) => void;
}

/**
 * Phase 8 M3: answers the API client's REAUTH_REQUIRED with a dialog. Requests that hit it at
 * the same time share one dialog; each is retried once it closes with a fresh session.
 */
export function ReauthProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const pending = React.useRef<PendingReauth>(undefined);

  React.useEffect(() => {
    apiClient.setReauthHandler(() => {
      if (pending.current !== undefined) return pending.current.promise;
      let resolve: (confirmed: boolean) => void = () => undefined;
      const promise = new Promise<boolean>((settle) => {
        resolve = settle;
      });
      pending.current = { promise, resolve };
      setOpen(true);
      return promise;
    });
    return () => {
      apiClient.setReauthHandler(undefined);
    };
  }, []);

  const finish = (confirmed: boolean) => {
    pending.current?.resolve(confirmed);
    pending.current = undefined;
    setOpen(false);
  };

  return (
    <>
      {children}
      <ReauthDialog open={open} onDone={finish} />
    </>
  );
}
