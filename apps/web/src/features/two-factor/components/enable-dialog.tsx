import * as React from 'react';

import type { TwoFactorSetup } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { useEnableTwoFactor, useTwoFactorSetup } from '../api.ts';
import { looksLikeCode } from '../codes.ts';
import { twoFactorErrorMessage } from '../messages.ts';

import { CodeField } from './code-field.tsx';

/** The key in groups of four, as people read it aloud or type it. */
const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

const svgSource = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

interface EnableTwoFactorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 2FA is on: hand the recovery codes to the dialog that shows them once. */
  onEnabled: (recoveryCodes: string[]) => void;
}

function SetupStep({ setup }: { setup: TwoFactorSetup }) {
  return (
    <div className="space-y-3">
      <p className="text-sm">
        1. Scan this QR code with an authenticator app (Google Authenticator, 1Password, Authy…).
      </p>
      <img
        src={svgSource(setup.qrSvg)}
        alt="QR code for your authenticator app"
        className="mx-auto size-48 rounded-md bg-white p-2"
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-primary">
          Can&apos;t scan? Enter a key instead
        </summary>
        <p className="mt-2">
          Choose &quot;enter a setup key&quot; in your app, then type:
          <code className="mt-1 block select-all rounded bg-muted px-2 py-1 font-mono tracking-wider">
            {grouped(setup.secret)}
          </code>
        </p>
      </details>
      <p className="text-sm">2. Enter the 6-digit code the app shows.</p>
    </div>
  );
}

/** F01: QR (or key) → confirm a code → 2FA on. Nothing changes until the code is right. */
export function EnableTwoFactorDialog({
  open,
  onOpenChange,
  onEnabled,
}: EnableTwoFactorDialogProps) {
  const setup = useTwoFactorSetup();
  const enable = useEnableTwoFactor();
  const [code, setCode] = React.useState('');
  const { mutate: startSetup, reset: resetSetup } = setup;

  React.useEffect(() => {
    if (open) startSetup();
  }, [open, startSetup]);

  const close = (next: boolean) => {
    if (next) return;
    setCode('');
    resetSetup();
    enable.reset();
    onOpenChange(false);
  };

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    enable.mutate(code, {
      onSuccess: ({ recoveryCodes }) => {
        close(false);
        onEnabled(recoveryCodes);
      },
    });
  };

  const error = setup.error ?? enable.error;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Turn on two-factor sign-in</DialogTitle>
          <DialogDescription>
            Signing in will also ask for a code from your phone. Other devices are signed out.
          </DialogDescription>
        </DialogHeader>
        <FormAlert message={error === null ? undefined : twoFactorErrorMessage(error)} />
        {setup.data === undefined ? (
          <p className="text-sm text-muted-foreground" role="status">
            {setup.isPending ? 'Preparing your QR code…' : ''}
          </p>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <SetupStep setup={setup.data} />
            <CodeField id="enable-2fa-code" value={code} onChange={setCode} />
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
              <Button type="submit" disabled={enable.isPending || !looksLikeCode(code)}>
                {enable.isPending ? 'Checking…' : 'Turn on'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
