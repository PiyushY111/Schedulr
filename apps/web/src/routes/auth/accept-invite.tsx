import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { z } from 'zod';

import { inviteAcceptSchema } from '@scheduler/shared';
import type { InvitePreview } from '@scheduler/shared';
import { Alert, Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert, PasswordField, TextField } from '../../components/form-field.tsx';
import { meQueryOptions, setupStatusQueryOptions, useLogout } from '../../features/auth/api.ts';
import { AuthCard, AuthGoogleOption } from '../../features/auth/components/auth-card.tsx';
import { invitePreviewQueryOptions, useAcceptInvite } from '../../features/team/api.ts';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../lib/form-errors.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { useNoIndex } from '../../lib/use-no-index.ts';

/** `?error=` from the Google callback (invite intent). */
const GOOGLE_ERRORS: Readonly<Record<string, string>> = {
  invite_email_mismatch:
    'That Google account uses a different email. Continue with the Google account for the invited address, or set a password below.',
  invite_invalid: 'This invite link is no longer valid.',
  email_exists: 'This email already has an account. Sign in instead.',
  google_already_linked: 'That Google account already belongs to another account.',
  already_signed_in: 'Log out first, then open the invite again.',
  oauth_state: 'Google sign-in expired or was interrupted. Please try again.',
  oauth_denied: 'Google sign-in was cancelled.',
  oauth_failed: 'Google sign-in failed. Please try again.',
  email_unverified: 'Your Google email address is not verified.',
};

const acceptFormSchema = inviteAcceptSchema.omit({ timeZone: true });
type AcceptForm = z.input<typeof acceptFormSchema>;
type AcceptFields = keyof AcceptForm;
const FIELDS: readonly AcceptFields[] = ['name', 'password'];

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Accepting would sign this browser in as someone else: the owner must log out first. */
function SignedInNotice({ email }: { email: string }) {
  const logout = useLogout();
  return (
    <AuthCard
      title="Log out first"
      description={`You're signed in as ${email}. This invite creates a new account, so log out before accepting it.`}
    >
      <Button
        className="auth-submit"
        disabled={logout.isPending}
        onClick={() => {
          logout.mutate(undefined, {
            onError: () => toast.error('Could not log out. Please try again.'),
          });
        }}
      >
        {logout.isPending ? 'Logging out…' : 'Log out'}
      </Button>
    </AuthCard>
  );
}

function InvalidInvite() {
  return (
    <AuthCard
      title="This invite has expired"
      description="The link was already used, revoked, or is past its 7 days. Ask the person who invited you to send a new one."
      footer={
        <span>
          Already joined?{' '}
          <Link
            to="/auth/login"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </span>
      }
    >
      <span className="sr-only">Invite unavailable</span>
    </AuthCard>
  );
}

function AcceptInviteForm({ token, invite }: { token: string; invite: InvitePreview }) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const googleErrorKey = search.get('error') ?? '';
  const googleError = Object.hasOwn(GOOGLE_ERRORS, googleErrorKey)
    ? GOOGLE_ERRORS[googleErrorKey]
    : undefined;
  const { data: status } = useQuery(setupStatusQueryOptions);
  const accept = useAcceptInvite(token);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AcceptForm, unknown, z.output<typeof acceptFormSchema>>({
    resolver: zodResolver(acceptFormSchema),
    defaultValues: { name: invite.name ?? '' },
  });

  const onSubmit = handleSubmit((values) => {
    accept.mutate(
      { ...values, timeZone: browserTimeZone() },
      {
        onSuccess: () => {
          void navigate('/app', { replace: true });
        },
        onError: (error) => {
          Object.entries(serverFieldErrors(error))
            .filter(([field]) => FIELDS.includes(field as AcceptFields))
            .forEach(([field, message], index) => {
              setError(field as AcceptFields, { message }, { shouldFocus: index === 0 });
            });
        },
      },
    );
  });

  const gone = accept.error instanceof ApiError && accept.error.code === 'INVITE_INVALID';
  if (gone) return <InvalidInvite />;
  const fieldErrorsOnly = shownOnFields(accept.error, FIELDS);

  return (
    <AuthCard
      title={`Join ${invite.ownerName} on Schedulr`}
      description={`${invite.ownerName} invited you to co-host. You'll connect your own calendar and set when you're available.`}
    >
      {googleError !== undefined && <Alert variant="destructive">{googleError}</Alert>}
      <FormAlert
        message={accept.isError && !fieldErrorsOnly ? formErrorMessage(accept.error) : undefined}
      />
      {status?.googleEnabled && (
        <AuthGoogleOption intent="invite" inviteToken={token} next="/app" />
      )}
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <TextField
          id="invite-email"
          label="Email"
          type="email"
          value={invite.email}
          readOnly
          hint="The invite was sent to this address"
        />
        <TextField
          id="name"
          label="Name"
          autoComplete="name"
          placeholder="Your full name"
          error={errors.name?.message}
          {...register('name')}
        />
        <PasswordField
          id="password"
          label="Password"
          autoComplete="new-password"
          placeholder="Make it a good one"
          hint="At least 12 characters"
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" className="auth-submit" disabled={accept.isPending}>
          {accept.isPending ? 'Joining…' : 'Accept invite'}
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <p className="auth-legal-note">
        By joining, you agree to our <Link to="/terms">Terms of use</Link> and acknowledge our{' '}
        <Link to="/privacy">Privacy policy</Link>.
      </p>
    </AuthCard>
  );
}

/** Phase 13 M0: `/auth/invite/:token`, the link in the co-host invite email. */
export function AcceptInvite() {
  useDocumentTitle('Accept your invite');
  useNoIndex();
  const { token = '' } = useParams();
  const me = useQuery(meQueryOptions);
  const invite = useQuery({ ...invitePreviewQueryOptions(token), enabled: me.data === null });

  if (me.isPending || (me.data === null && invite.isPending)) {
    return (
      <div role="status" aria-label="Loading invite">
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }
  if (me.data) return <SignedInNotice email={me.data.email} />;
  if (invite.isError || invite.data === undefined) {
    const gone = invite.error instanceof ApiError && invite.error.status === 410;
    return gone ? (
      <InvalidInvite />
    ) : (
      <AuthCard title="Could not load the invite">
        <FormAlert message={formErrorMessage(invite.error)} />
      </AuthCard>
    );
  }
  return <AcceptInviteForm token={token} invite={invite.data} />;
}
