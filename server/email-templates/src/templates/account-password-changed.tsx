/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { RESET_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountPasswordChangedSchema } from '../schemas';
import type { AccountNoticeData } from '../schemas';

export function AccountPasswordChanged({ name }: AccountNoticeData) {
  return (
    <AccountMessage
      heading="Your password was changed"
      name={name}
      intro="The password for your account was just changed, and other devices were signed out."
      outro={RESET_IF_NOT_YOU}
    />
  );
}

AccountPasswordChanged.PreviewProps = accountPasswordChangedSchema.parse(
  fixtures['account.password-changed'],
);

export default AccountPasswordChanged;
