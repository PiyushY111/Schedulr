import type { AccountTwoFactorNoticeData } from '../schemas';

/** F01: subject and heading of each two-factor notice. */
export const TWO_FACTOR_SUBJECTS: Readonly<Record<AccountTwoFactorNoticeData['event'], string>> = {
  enabled: 'Two-factor sign-in is on',
  disabled: 'Two-factor sign-in was turned off',
  'recovery-code-used': 'A recovery code was used to sign in',
  'too-many-attempts': 'Someone entered wrong sign-in codes',
};
