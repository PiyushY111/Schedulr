/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { IGNORE_IF_NOT_YOU } from '../components/account-copy';
import { fixtures } from '../fixtures';
import { accountCoHostInviteSchema } from '../schemas';
import type { AccountCoHostInviteData } from '../schemas';

export function AccountCoHostInvite({
  name,
  inviterName,
  link,
  expiresInMinutes,
}: AccountCoHostInviteData) {
  return (
    <AccountMessage
      heading={`Join ${inviterName} on Schedulr`}
      name={name}
      intro={`${inviterName} invited you to co-host meetings. Set up your account to connect your own calendar and choose when you're available.`}
      action={{ label: 'Accept invite', href: link, expiresInMinutes }}
      outro={IGNORE_IF_NOT_YOU}
    />
  );
}

AccountCoHostInvite.PreviewProps = accountCoHostInviteSchema.parse(
  fixtures['account.co-host-invite'],
);

export default AccountCoHostInvite;
