/** @jsxRuntime automatic */
import { AccountMessage } from '../components';
import { RESET_IF_NOT_YOU } from '../components/account-copy';
import { TWO_FACTOR_SUBJECTS } from '../components/two-factor-copy';
import { fixtures } from '../fixtures';
import { accountTwoFactorNoticeSchema } from '../schemas';
import type { AccountTwoFactorNoticeData } from '../schemas';

const codesLeft = (left: number) =>
  left === 1 ? '1 recovery code is left' : `${String(left)} recovery codes are left`;

function introOf({ event, recoveryCodesLeft = 0 }: AccountTwoFactorNoticeData): string {
  switch (event) {
    case 'enabled':
      return 'Two-factor sign-in is now on for your account. Signing in needs a code from your authenticator app, and other devices were signed out.';
    case 'disabled':
      return 'Two-factor sign-in was turned off for your account. Signing in now needs only your password or Google.';
    case 'recovery-code-used':
      return `A recovery code was just used to sign in to your account. ${codesLeft(recoveryCodesLeft)}; you can make new ones in Settings → Security.`;
    case 'too-many-attempts':
      return 'Someone signed in with your password but then entered several wrong two-factor codes, so we stopped that sign-in.';
  }
}

/** F01: a security notice about two-factor sign-in. */
export function AccountTwoFactorNotice(data: AccountTwoFactorNoticeData) {
  return (
    <AccountMessage
      heading={TWO_FACTOR_SUBJECTS[data.event]}
      name={data.name}
      intro={introOf(data)}
      outro={RESET_IF_NOT_YOU}
    />
  );
}

AccountTwoFactorNotice.PreviewProps = accountTwoFactorNoticeSchema.parse(
  fixtures['account.two-factor-notice'],
);

export default AccountTwoFactorNotice;
