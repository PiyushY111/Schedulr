/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { IGNORE_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountEmailChangeSchema } from '../schemas';
import type { AccountEmailChangeData } from '../schemas';

export function AccountEmailChange({
  name,
  link,
  expiresInMinutes,
  newEmail,
}: AccountEmailChangeData) {
  return (
    <AccountMessage
      heading="Confirm your new email"
      name={name}
      intro={`Confirm ${newEmail} to make it the email for your account.`}
      action={{ label: 'Confirm new email', href: link, expiresInMinutes }}
      outro={IGNORE_IF_NOT_YOU}
    />
  );
}

AccountEmailChange.PreviewProps = accountEmailChangeSchema.parse(fixtures['account.email-change']);

export default AccountEmailChange;
