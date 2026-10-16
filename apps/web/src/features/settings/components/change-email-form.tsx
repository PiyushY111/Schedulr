import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { emailSchema } from '@scheduler/shared';
import { Alert, Button } from '@scheduler/ui';

import { FormAlert, PasswordField, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useRequestEmailChange } from '../api.ts';

const schema = z.object({ newEmail: emailSchema, currentPassword: z.string() });
type Form = z.input<typeof schema>;

export function ChangeEmailForm({ hasPassword, email }: { hasPassword: boolean; email: string }) {
  const request = useRequestEmailChange();
  const {
    register,
    handleSubmit,
    getValues,
    setError,
    formState: { errors },
  } = useForm<Form, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { newEmail: '', currentPassword: '' },
  });

  const onSubmit = handleSubmit(({ newEmail, currentPassword }) => {
    request.mutate(hasPassword ? { newEmail, currentPassword } : { newEmail }, {
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'EMAIL_TAKEN') {
          setError('newEmail', { message: 'This email is already in use' }, { shouldFocus: true });
        } else if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
          setError('currentPassword', { message: 'Password is incorrect' }, { shouldFocus: true });
        }
      },
    });
  });

  if (request.isSuccess) {
    return (
      <Alert role="status">
        Check your new inbox: we sent a confirmation link to {getValues('newEmail')}. Your email
        stays {email} until you confirm.
      </Alert>
    );
  }

  const handled =
    request.error instanceof ApiError &&
    ['EMAIL_TAKEN', 'INVALID_CREDENTIALS'].includes(request.error.code);

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      <FormAlert
        message={request.isError && !handled ? formErrorMessage(request.error) : undefined}
      />
      <TextField
        id="new-email"
        label="New email"
        type="email"
        autoComplete="email"
        error={errors.newEmail?.message}
        {...register('newEmail')}
      />
      {hasPassword && (
        <PasswordField
          id="email-password"
          label="Password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
      )}
      <Button type="submit" disabled={request.isPending}>
        Send confirmation link
      </Button>
    </form>
  );
}
