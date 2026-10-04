/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { RESET_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountEmailChangedNoticeSchema } from '../schemas';
import type { AccountEmailChangedNoticeData } from '../schemas';

export function AccountEmailChangedNotice({ name, newEmail }: AccountEmailChangedNoticeData) {
  return (
    <AccountMessage
      heading="Your email was changed"
      name={name}
      intro={`The email for your account was changed to ${newEmail}. This address will no longer receive account emails.`}
      outro={RESET_IF_NOT_YOU}
    />
  );
}

AccountEmailChangedNotice.PreviewProps = accountEmailChangedNoticeSchema.parse(
  fixtures['account.email-changed-notice'],
);

export default AccountEmailChangedNotice;
