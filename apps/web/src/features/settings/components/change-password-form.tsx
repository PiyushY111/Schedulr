import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { passwordSchema } from '@scheduler/shared';
import { Button, toast } from '@scheduler/ui';

import { FormAlert, PasswordField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../../lib/form-errors.ts';
import { useChangePassword } from '../api.ts';

const schema = z
  .object({ currentPassword: z.string(), newPassword: passwordSchema, confirm: z.string() })
  .refine((values) => values.newPassword === values.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });
type Form = z.infer<typeof schema>;

/** "Change password", or "Set a password" for an owner who only signs in with Google. */
export function ChangePasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const change = useChangePassword();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });

  const onSubmit = handleSubmit(({ currentPassword, newPassword }) => {
    change.mutate(hasPassword ? { currentPassword, newPassword } : { newPassword }, {
      onSuccess: () => {
        reset();
        toast.success(
          hasPassword ? 'Password changed. Other devices were signed out.' : 'Password set',
        );
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
          setError(
            'currentPassword',
            { message: 'Current password is incorrect' },
            { shouldFocus: true },
          );
          return;
        }
        const message = serverFieldErrors(error).newPassword;
        if (message) setError('newPassword', { message }, { shouldFocus: true });
      },
    });
  });

  const handled =
    (change.error instanceof ApiError && change.error.code === 'INVALID_CREDENTIALS') ||
    shownOnFields(change.error, ['newPassword']);

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      <FormAlert
        message={change.isError && !handled ? formErrorMessage(change.error) : undefined}
      />
      {hasPassword && (
        <PasswordField
          id="current-password"
          label="Current password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
      )}
      <PasswordField
        id="new-password"
        label="New password"
        autoComplete="new-password"
        hint="At least 12 characters"
        error={errors.newPassword?.message}
        {...register('newPassword')}
      />
      <PasswordField
        id="confirm-password"
        label="Confirm new password"
        autoComplete="new-password"
        error={errors.confirm?.message}
        {...register('confirm')}
      />
      <Button type="submit" disabled={change.isPending}>
        {hasPassword ? 'Change password' : 'Set password'}
      </Button>
    </form>
  );
}
