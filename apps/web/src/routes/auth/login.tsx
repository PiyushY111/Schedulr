import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { z } from 'zod';

import { loginSchema } from '@scheduler/shared';
import { Alert, Button } from '@scheduler/ui';

import { FormAlert, PasswordField, TextField } from '../../components/form-field.tsx';
import {
  needsTwoFactor,
  setupStatusQueryOptions,
  twoFactorPath,
  useLogin,
} from '../../features/auth/api.ts';
import { AuthCard, AuthGoogleOption } from '../../features/auth/components/auth-card.tsx';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { safeNext } from '../../lib/safe-next.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** `?error=` from the Google callback and `?notice=` from redirects. */
const NOTICES: Readonly<Record<string, string>> = {
  signup_closed: 'Sign-up is closed right now. If you already have an account, sign in.',
  email_exists:
    'That email already has an account. Sign in with your password, then link Google in Settings.',
  google_not_linked:
    'That Google account is not linked to this account. Sign in with your password, then link Google in Settings.',
  oauth_state: 'Google sign-in expired or was interrupted. Please try again.',
  oauth_denied: 'Google sign-in was cancelled.',
  oauth_failed: 'Google sign-in failed. Please try again.',
  two_factor_expired: 'Your sign-in expired before the code was entered. Please sign in again.',
  email_unverified: 'Your Google email address is not verified.',
};

type LoginForm = z.input<typeof loginSchema>;

export function Login() {
  useDocumentTitle('Sign in');
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(search.get('next'));
  const noticeKey = search.get('error') ?? search.get('notice') ?? '';
  const notice = Object.hasOwn(NOTICES, noticeKey) ? NOTICES[noticeKey] : undefined;
  const { data: status } = useQuery(setupStatusQueryOptions);
  const login = useLogin();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginForm, unknown, z.output<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = handleSubmit((values) => {
    login.mutate(values, {
      onSuccess: (response) => {
        void navigate(needsTwoFactor(response) ? twoFactorPath(next) : next, { replace: true });
      },
    });
  });

  return (
    <AuthCard
      title="Welcome back"
      description="A little less planning starts here. Sign in to your account."
      footer={
        <>
          {status?.signupOpen && (
            <span>
              New to Schedulr?{' '}
              <Link
                to="/auth/signup"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Create an account
              </Link>
            </span>
          )}
        </>
      }
    >
      {notice && <Alert variant="warning">{notice}</Alert>}
      <FormAlert message={login.isError ? formErrorMessage(login.error) : undefined} />
      {status?.googleEnabled && <AuthGoogleOption intent="login" next={next} />}
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <PasswordField
          id="password"
          label="Password"
          autoComplete="current-password"
          placeholder="Enter your password"
          error={errors.password?.message}
          {...register('password')}
        />
        <Link to="/auth/forgot" className="auth-forgot">
          Forgot your password?
        </Link>
        <Button type="submit" className="auth-submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
    </AuthCard>
  );
}
