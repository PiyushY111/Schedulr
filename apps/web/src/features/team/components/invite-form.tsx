import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { displayNameSchema, emailSchema } from '@scheduler/shared';
import { Button, toast } from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../../lib/form-errors.ts';
import { useInviteCoHost } from '../api.ts';

/** The name is optional: an empty field is sent as no name. */
const inviteFormSchema = z.object({
  email: emailSchema,
  name: z.union([z.literal(''), displayNameSchema]),
});
type InviteForm = z.input<typeof inviteFormSchema>;
const FIELDS = ['email', 'name'] as const;

const CONFLICTS: Readonly<Record<string, string>> = {
  EMAIL_TAKEN: 'This email already has a Schedulr account.',
  INVITE_PENDING: 'This person already has an open invite. Resend it from the list below.',
};

export function InviteForm() {
  const invite = useInviteCoHost();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<InviteForm, unknown, z.output<typeof inviteFormSchema>>({
    resolver: zodResolver(inviteFormSchema),
    defaultValues: { email: '', name: '' },
  });

  const onSubmit = handleSubmit(({ email, name }) => {
    invite.mutate(
      { email, ...(name ? { name } : {}) },
      {
        onSuccess: () => {
          toast.success(`Invite sent to ${email}`);
          reset();
        },
        onError: (error) => {
          const conflict = error instanceof ApiError ? CONFLICTS[error.code] : undefined;
          if (conflict !== undefined) {
            setError('email', { message: conflict }, { shouldFocus: true });
            return;
          }
          Object.entries(serverFieldErrors(error))
            .filter(([field]) => (FIELDS as readonly string[]).includes(field))
            .forEach(([field, message]) => {
              setError(field as (typeof FIELDS)[number], { message });
            });
        },
      },
    );
  });

  const handled =
    shownOnFields(invite.error, FIELDS) ||
    (invite.error instanceof ApiError && invite.error.code in CONFLICTS);

  return (
    <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      <FormAlert
        message={invite.isError && !handled ? formErrorMessage(invite.error) : undefined}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="invite-email"
          label="Email"
          type="email"
          autoComplete="off"
          placeholder="colleague@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          id="invite-name"
          label="Name (optional)"
          autoComplete="off"
          placeholder="Their name"
          error={errors.name?.message}
          {...register('name')}
        />
      </div>
      <Button type="submit" disabled={invite.isPending}>
        {invite.isPending ? 'Sending…' : 'Send invite'}
      </Button>
    </form>
  );
}
