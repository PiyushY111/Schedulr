import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import type { Me } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { formatDayHeading, fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import {
  twoFactorStatusQueryOptions,
  useDisableTwoFactor,
  useRegenerateRecoveryCodes,
} from '../api.ts';
import { twoFactorErrorMessage } from '../messages.ts';

import { EnableTwoFactorDialog } from './enable-dialog.tsx';
import { RecoveryCodesDialog } from './recovery-codes-dialog.tsx';

/** "Mon, Oct 20" in the owner's zone. */
const dateOf = (iso: string, me: Me) =>
  formatDayHeading(localDateOf(fromIsoUtc(iso), parseZone(me.timeZone)), me.locale);

function TurnOffButton() {
  const disable = useDisableTwoFactor();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disable.isPending}>
          Turn off
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Turn off two-factor sign-in?</AlertDialogTitle>
          <AlertDialogDescription>
            Signing in will need only your password or Google. Your recovery codes stop working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it on</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              disable.mutate(undefined, {
                onSuccess: () => toast.success('Two-factor sign-in is off'),
                onError: (error) => toast.error(twoFactorErrorMessage(error)),
              });
            }}
          >
            Turn off
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** F01 Settings → Security: status, turn on (QR + code), new recovery codes, turn off. */
export function TwoFactorCard({ me }: { me: Me }) {
  const { data: status, isPending } = useQuery(twoFactorStatusQueryOptions);
  const regenerate = useRegenerateRecoveryCodes();
  const [enabling, setEnabling] = React.useState(false);
  const [codes, setCodes] = React.useState<string[]>();

  if (isPending) return <Skeleton className="h-16 w-full" />;
  const enabled = status?.enabled === true;

  return (
    <div className="space-y-3">
      {enabled ? (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="success">On</Badge>
            {status.enabledAt !== null && `Since ${dateOf(status.enabledAt, me)}.`}{' '}
            {`${String(status.recoveryCodesLeft)} of 10 recovery codes left.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={regenerate.isPending}
              onClick={() => {
                regenerate.mutate(undefined, {
                  onSuccess: ({ recoveryCodes }) => {
                    setCodes(recoveryCodes);
                  },
                  onError: (error) => toast.error(twoFactorErrorMessage(error)),
                });
              }}
            >
              New recovery codes
            </Button>
            <TurnOffButton />
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Off. Turn it on so a stolen password alone cannot open your account.
          </p>
          <Button
            size="sm"
            onClick={() => {
              setEnabling(true);
            }}
          >
            Turn on two-factor sign-in
          </Button>
        </>
      )}
      <EnableTwoFactorDialog
        open={enabling}
        onOpenChange={setEnabling}
        onEnabled={(recoveryCodes) => {
          toast.success('Two-factor sign-in is on');
          setCodes(recoveryCodes);
        }}
      />
      <RecoveryCodesDialog
        codes={codes}
        onClose={() => {
          setCodes(undefined);
        }}
      />
    </div>
  );
}
