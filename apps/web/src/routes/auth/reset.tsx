import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { passwordSchema } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { FormAlert, PasswordField } from '../../components/form-field.tsx';
import { needsTwoFactor, twoFactorPath, useResetPassword } from '../../features/auth/api.ts';
import { AuthCard } from '../../features/auth/components/auth-card.tsx';
import { useLinkToken } from '../../features/auth/use-link-token.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../lib/form-errors.ts';

const resetFormSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });
type ResetForm = z.infer<typeof resetFormSchema>;

export function Reset() {
  const token = useLinkToken();
  const navigate = useNavigate();
  const reset = useResetPassword();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ResetForm>({ resolver: zodResolver(resetFormSchema) });

  const onSubmit = handleSubmit(({ password }) => {
    reset.mutate(
      { token: token ?? '', password },
      {
        onSuccess: (response) => {
          // F01: a reset keeps 2FA on; the code step still comes before the account.
          void navigate(needsTwoFactor(response) ? twoFactorPath('/app') : '/app', {
            replace: true,
          });
        },
        onError: (error) => {
          const message = serverFieldErrors(error).password;
          if (message) setError('password', { message }, { shouldFocus: true });
        },
      },
    );
  });

  const fieldError = shownOnFields(reset.error, ['password']);

  return (
    <AuthCard
      title="Choose a new password"
      description="Other devices will be signed out"
      footer={
        <Link
          to="/auth/forgot"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Need a new link?
        </Link>
      }
    >
      <FormAlert
        message={
          token === null
            ? 'This link is invalid or has expired.'
            : reset.isError && !fieldError
              ? formErrorMessage(reset.error)
              : undefined
        }
      />
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <PasswordField
          id="password"
          label="New password"
          autoComplete="new-password"
          hint="At least 12 characters. A few unrelated words work well."
          error={errors.password?.message}
          {...register('password')}
        />
        <PasswordField
          id="confirm"
          label="Confirm password"
          autoComplete="new-password"
          error={errors.confirm?.message}
          {...register('confirm')}
        />
        <Button type="submit" className="w-full" disabled={reset.isPending || token === null}>
          Set new password
        </Button>
      </form>
    </AuthCard>
  );
}
