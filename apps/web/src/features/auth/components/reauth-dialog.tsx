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
import type { ReauthReason } from '../../../lib/api-client.ts';
import { env } from '../../../lib/env.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { stepUp } from '../../two-factor/api.ts';
import { looksLikeCode } from '../../two-factor/codes.ts';
import { CodeField } from '../../two-factor/components/code-field.tsx';
import { twoFactorErrorMessage } from '../../two-factor/messages.ts';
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

/** F01 step-up: the account has 2FA, so the proof is a fresh code from the app. */
function StepUpDialog({ open, onDone }: ReauthDialogProps) {
  const queryClient = useQueryClient();
  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string>();
  const [pending, setPending] = React.useState(false);

  const close = (confirmed: boolean) => {
    setCode('');
    setError(undefined);
    onDone(confirmed);
  };

  const submit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      const { me } = await stepUp(code);
      queryClient.setQueryData(ME_KEY, me);
      close(true);
    } catch (caught) {
      setError(twoFactorErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };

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
            For your security, enter a code from your authenticator app to make this change.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <FormAlert message={error} />
          <CodeField id="step-up-code" value={code} onChange={setCode} />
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
            <Button type="submit" disabled={pending || !looksLikeCode(code)}>
              {pending ? 'Checking…' : 'Confirm'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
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
 * Phase 8 M3: answers the API client's REAUTH_REQUIRED with a dialog (F01: STEP_UP_REQUIRED with
 * the code dialog). Requests that hit it at the same time share one dialog; each is retried once
 * it closes with a fresh session.
 */
export function ReauthProvider({ children }: { children: React.ReactNode }) {
  const [reason, setReason] = React.useState<ReauthReason>();
  const pending = React.useRef<PendingReauth>(undefined);

  React.useEffect(() => {
    apiClient.setReauthHandler((asked) => {
      if (pending.current !== undefined) return pending.current.promise;
      let resolve: (confirmed: boolean) => void = () => undefined;
      const promise = new Promise<boolean>((settle) => {
        resolve = settle;
      });
      pending.current = { promise, resolve };
      setReason(asked);
      return promise;
    });
    return () => {
      apiClient.setReauthHandler(undefined);
    };
  }, []);

  const finish = (confirmed: boolean) => {
    pending.current?.resolve(confirmed);
    pending.current = undefined;
    setReason(undefined);
  };

  return (
    <>
      {children}
      <ReauthDialog open={reason === 'REAUTH_REQUIRED'} onDone={finish} />
      <StepUpDialog open={reason === 'STEP_UP_REQUIRED'} onDone={finish} />
    </>
  );
}
