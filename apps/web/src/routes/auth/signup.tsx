import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import type { z } from 'zod';

import { signupSchema } from '@scheduler/shared';
import type { BotCheck } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { FormAlert, PasswordField, TextField } from '../../components/form-field.tsx';
import {
  setupStatusQueryOptions,
  signupChallengeQueryOptions,
  useSignup,
} from '../../features/auth/api.ts';
import { AuthCard, AuthGoogleOption } from '../../features/auth/components/auth-card.tsx';
import { HoneypotField } from '../../features/booking/components/honeypot-field.tsx';
import { TurnstileWidget } from '../../features/booking/components/turnstile-widget.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../lib/form-errors.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** The time zone is taken from the browser; everything else is typed. */
const signupFormSchema = signupSchema.omit({ timeZone: true });
type SignupForm = z.input<typeof signupFormSchema>;
type SignupFields = keyof SignupForm;
const FIELDS: readonly SignupFields[] = ['name', 'email', 'username', 'password'];

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function Signup() {
  useDocumentTitle('Create your account');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: status } = useQuery(setupStatusQueryOptions);
  const { data: botCheck = null } = useQuery(signupChallengeQueryOptions);
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = React.useState(0);
  const turnstileSiteKey = botCheck?.turnstileSiteKey ?? null;
  const signup = useSignup();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<SignupForm, unknown, z.output<typeof signupFormSchema>>({
    resolver: zodResolver(signupFormSchema),
  });

  /** The bot fields for this submit; undefined when the API wants none. */
  const botFields = (website: string): BotCheck | undefined => {
    if (botCheck === null) return undefined;
    return {
      formToken: botCheck.formToken,
      ...(turnstileToken === null ? {} : { turnstileToken }),
      ...(website === '' ? {} : { website }),
    };
  };

  /** Tokens are single-use: after a failed submit, solve a fresh check with a fresh form token. */
  const resetBotCheck = () => {
    if (botCheck === null) return;
    setTurnstileToken(null);
    setTurnstileReset((count) => count + 1);
    void queryClient.invalidateQueries({ queryKey: signupChallengeQueryOptions.queryKey });
  };

  /** `website` is the honeypot's value, read from the submitted form. */
  const submitWith = (website: string) =>
    handleSubmit((values) => {
      const bot = botFields(website);
      signup.mutate(
        { ...values, timeZone: browserTimeZone(), ...(bot === undefined ? {} : { bot }) },
        {
          onSuccess: () => {
            void navigate('/app', { replace: true });
          },
          onError: (error) => {
            resetBotCheck();
            if (error instanceof ApiError && error.code === 'SIGNUP_CLOSED') {
              void navigate('/auth/login?notice=signup_closed', { replace: true });
              return;
            }
            if (error instanceof ApiError && error.code === 'EMAIL_TAKEN') {
              setError(
                'email',
                { message: 'This email already has an account. Sign in instead.' },
                { shouldFocus: true },
              );
              return;
            }
            if (error instanceof ApiError && error.code === 'USERNAME_TAKEN') {
              setError('username', { message: 'This username is taken' }, { shouldFocus: true });
              return;
            }
            Object.entries(serverFieldErrors(error))
              .filter(([field]) => FIELDS.includes(field as SignupFields))
              .forEach(([field, message], index) => {
                setError(field as SignupFields, { message }, { shouldFocus: index === 0 });
              });
          },
        },
      );
    });

  const fieldErrorsOnly = shownOnFields(signup.error, FIELDS);

  return (
    <AuthCard
      title="Create your account"
      description="Make room for your next good conversation. We’ll email you a link to confirm your address."
      footer={
        <span>
          Already have an account?{' '}
          <Link
            to="/auth/login"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </span>
      }
    >
      <FormAlert
        message={signup.isError && !fieldErrorsOnly ? formErrorMessage(signup.error) : undefined}
      />
      {status?.googleEnabled && (
        <AuthGoogleOption intent="signup" next="/app" label="Sign up with Google" />
      )}
      <form
        noValidate
        onSubmit={(event) => {
          const website = new FormData(event.currentTarget).get('website');
          void submitWith(typeof website === 'string' ? website : '')(event);
        }}
        className="space-y-4"
      >
        <TextField
          id="name"
          label="Name"
          autoComplete="name"
          placeholder="Your full name"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          id="username"
          label="Username"
          autoComplete="username"
          placeholder="yourname"
          hint="Your public page will be /username"
          error={errors.username?.message}
          {...register('username')}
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
        {botCheck !== null && <HoneypotField ref={null} />}
        {turnstileSiteKey !== null && (
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            cData="signup"
            resetKey={turnstileReset}
            onToken={setTurnstileToken}
          />
        )}
        <Button
          type="submit"
          className="auth-submit"
          disabled={signup.isPending || (turnstileSiteKey !== null && turnstileToken === null)}
        >
          {signup.isPending ? 'Creating account…' : 'Create account'}
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <p className="auth-legal-note">
        By creating an account, you agree to our <Link to="/terms">Terms of use</Link> and
        acknowledge our <Link to="/privacy">Privacy policy</Link>.
      </p>
    </AuthCard>
  );
}
