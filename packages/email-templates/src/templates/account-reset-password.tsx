/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { IGNORE_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountResetPasswordSchema } from '../schemas';
import type { AccountActionData } from '../schemas';

export function AccountResetPassword({ name, link, expiresInMinutes }: AccountActionData) {
  return (
    <AccountMessage
      heading="Reset your password"
      name={name}
      intro="Someone asked to reset the password for your account."
      action={{ label: 'Choose a new password', href: link, expiresInMinutes }}
      outro={IGNORE_IF_NOT_YOU}
    />
  );
}

AccountResetPassword.PreviewProps = accountResetPasswordSchema.parse(
  fixtures['account.reset-password'],
);

export default AccountResetPassword;
