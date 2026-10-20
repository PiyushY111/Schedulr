import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@scheduler/ui';

import { meQueryOptions, setupStatusQueryOptions } from '../../../features/auth/api.ts';
import { ChangeEmailForm } from '../../../features/settings/components/change-email-form.tsx';
import { ChangePasswordForm } from '../../../features/settings/components/change-password-form.tsx';
import { DeleteAccountDialog } from '../../../features/settings/components/delete-account-dialog.tsx';
import { GoogleLinkCard } from '../../../features/settings/components/google-link-card.tsx';
import { SessionsList } from '../../../features/settings/components/sessions-list.tsx';
import { TwoFactorCard } from '../../../features/two-factor/components/two-factor-card.tsx';

export function SecuritySettings() {
  const { data: me } = useSuspenseQuery(meQueryOptions);
  const { data: status } = useQuery(setupStatusQueryOptions);
  const [search] = useSearchParams();
  if (me === null) return null;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{me.hasPassword ? 'Change password' : 'Set a password'}</CardTitle>
          <CardDescription>
            {me.hasPassword
              ? 'Other devices are signed out when you change it.'
              : 'You sign in with Google. A password gives you a second way in.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm hasPassword={me.hasPassword} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Email</CardTitle>
          <CardDescription>
            Currently {me.email}. We confirm a new address before switching.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangeEmailForm hasPassword={me.hasPassword} email={me.email} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Two-factor sign-in</CardTitle>
          <CardDescription>
            A code from an authenticator app on your phone, asked for after your password or Google.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TwoFactorCard me={me} />
        </CardContent>
      </Card>
      {(status?.googleEnabled === true || me.googleLinked) && (
        <Card>
          <CardHeader>
            <CardTitle>Google</CardTitle>
            <CardDescription>Sign in with your Google account.</CardDescription>
          </CardHeader>
          <CardContent>
            <GoogleLinkCard
              linked={me.googleLinked}
              hasPassword={me.hasPassword}
              error={search.get('error')}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Devices</CardTitle>
          <CardDescription>Browsers where you are signed in.</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionsList />
        </CardContent>
      </Card>
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete account</CardTitle>
          <CardDescription>
            Removes your booking page and everything in this account. Cancel upcoming bookings
            first.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DeleteAccountDialog username={me.username} />
        </CardContent>
      </Card>
    </>
  );
}
