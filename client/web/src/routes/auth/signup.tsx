import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import type { z } from 'zod';

import { signupSchema } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { FormAlert, PasswordField, TextField } from '../../components/form-field.tsx';
import { setupStatusQueryOptions, useSignup } from '../../features/auth/api.ts';
import { AuthCard } from '../../features/auth/components/auth-card.tsx';
import { GoogleButton } from '../../features/auth/components/google-button.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../lib/form-errors.ts';

/** The time zone is taken from the browser; everything else is typed. */
const signupFormSchema = signupSchema.omit({ timeZone: true });
type SignupForm = z.input<typeof signupFormSchema>;
type SignupFields = keyof SignupForm;
const FIELDS: readonly SignupFields[] = ['name', 'email', 'username', 'password'];

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function Signup() {
  const navigate = useNavigate();
  const { data: status } = useQuery(setupStatusQueryOptions);
  const signup = useSignup();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<SignupForm, unknown, z.output<typeof signupFormSchema>>({
    resolver: zodResolver(signupFormSchema),
  });

  const onSubmit = handleSubmit((values) => {
    signup.mutate(
      { ...values, timeZone: browserTimeZone() },
      {
        onSuccess: () => {
          void navigate('/app', { replace: true });
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'OWNER_EXISTS') {
            void navigate('/auth/login?notice=owner_exists', { replace: true });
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
      title="Create the owner account"
      description="You will be the only account on this scheduler"
      footer={
        <span>
          Already set up?{' '}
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
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <TextField
          id="name"
          label="Name"
          autoComplete="name"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          id="username"
          label="Username"
          autoComplete="username"
          hint="Your public page will be /username"
          error={errors.username?.message}
          {...register('username')}
        />
        <PasswordField
          id="password"
          label="Password"
          autoComplete="new-password"
          hint="At least 12 characters"
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" className="w-full" disabled={signup.isPending}>
          {signup.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
      {status?.googleEnabled && (
        <GoogleButton intent="signup" next="/app" label="Sign up with Google" />
      )}
    </AuthCard>
  );
}
