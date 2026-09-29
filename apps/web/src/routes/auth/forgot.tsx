import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import type { z } from 'zod';

import { forgotPasswordSchema } from '@scheduler/shared';
import { Alert, Button } from '@scheduler/ui';

import { FormAlert, TextField } from '../../components/form-field.tsx';
import { useForgotPassword } from '../../features/auth/api.ts';
import { AuthCard } from '../../features/auth/components/auth-card.tsx';
import { formErrorMessage } from '../../lib/form-errors.ts';

type ForgotForm = z.input<typeof forgotPasswordSchema>;

export function Forgot() {
  const forgot = useForgotPassword();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotForm, unknown, z.output<typeof forgotPasswordSchema>>({
    resolver: zodResolver(forgotPasswordSchema),
  });

  const onSubmit = handleSubmit(({ email }) => {
    forgot.mutate(email);
  });

  const footer = (
    <Link to="/auth/login" className="font-medium text-primary underline-offset-4 hover:underline">
      Back to sign in
    </Link>
  );

  if (forgot.isSuccess) {
    return (
      <AuthCard title="Check your email" footer={footer}>
        {/* Same words whether or not the account exists: no enumeration. */}
        <Alert role="status">
          If an account exists for that email, we sent a link to reset the password.
        </Alert>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Reset your password" description="We will email you a link" footer={footer}>
      <FormAlert message={forgot.isError ? formErrorMessage(forgot.error) : undefined} />
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <Button type="submit" className="w-full" disabled={forgot.isPending}>
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}
