/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { IGNORE_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountVerifyEmailSchema } from '../schemas';
import type { AccountActionData } from '../schemas';

export function AccountVerifyEmail({ name, link, expiresInMinutes }: AccountActionData) {
  return (
    <AccountMessage
      heading="Verify your email"
      name={name}
      intro="Confirm this is your email address to finish setting up your account."
      action={{ label: 'Verify email', href: link, expiresInMinutes }}
      outro={IGNORE_IF_NOT_YOU}
    />
  );
}

AccountVerifyEmail.PreviewProps = accountVerifyEmailSchema.parse(fixtures['account.verify-email']);

export default AccountVerifyEmail;
