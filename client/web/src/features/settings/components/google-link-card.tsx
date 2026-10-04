import { Alert, Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { GoogleButton } from '../../auth/components/google-button.tsx';
import { useUnlinkGoogle } from '../api.ts';

const LINK_ERRORS: Readonly<Record<string, string>> = {
  google_already_linked:
    'That Google account is already linked, or this account is linked to another one.',
  oauth_state: 'Linking expired or was interrupted. Please try again.',
  oauth_denied: 'Linking was cancelled.',
  oauth_failed: 'Linking failed. Please try again.',
  email_unverified: 'That Google email address is not verified.',
  reauth_required:
    'For your security, confirm it is you first: sign out and back in, then link Google within 10 minutes.',
  reauth_failed:
    'Google could not confirm it is you. Sign in with the linked Google account and try again.',
};

interface GoogleLinkCardProps {
  linked: boolean;
  hasPassword: boolean;
  error: string | null;
}

export function GoogleLinkCard({ linked, hasPassword, error }: GoogleLinkCardProps) {
  const unlink = useUnlinkGoogle();
  const message = error && Object.hasOwn(LINK_ERRORS, error) ? LINK_ERRORS[error] : undefined;

  return (
    <div className="space-y-3">
      {message && (
        <Alert role="alert" variant="destructive">
          {message}
        </Alert>
      )}
      {linked ? (
        <>
          <p className="text-sm">Your Google account is linked. You can sign in with it.</p>
          <Button
            variant="outline"
            // aria-disabled (not disabled) keeps it focusable, so the reason below is reachable.
            aria-disabled={!hasPassword || unlink.isPending}
            aria-describedby={hasPassword ? undefined : 'unlink-help'}
            onClick={() => {
              if (!hasPassword || unlink.isPending) return;
              unlink.mutate(undefined, {
                onSuccess: () => toast.success('Google account unlinked'),
                onError: (unlinkError) => toast.error(formErrorMessage(unlinkError)),
              });
            }}
          >
            Unlink Google
          </Button>
          {!hasPassword && (
            <p id="unlink-help" className="text-sm text-muted-foreground">
              Set a password first, so you can still sign in.
            </p>
          )}
        </>
      ) : (
        <GoogleButton intent="link" next="/app/settings/security" label="Link Google account" />
      )}
    </div>
  );
}
