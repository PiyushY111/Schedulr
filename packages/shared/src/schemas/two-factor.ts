import { z } from 'zod';

/** F01 D2: six digits. */
export const TOTP_DIGITS = 6;
/** F01 D3: ten codes per account. */
export const RECOVERY_CODE_COUNT = 10;
/** Upper bound before normalising: a pasted code with stray spaces, never a payload. */
const RAW_CODE_MAX_LENGTH = 32;

/** Spaces and dashes are how people paste codes ("123 456", "abcd-efgh-23"); both are ignored. */
const stripSeparators = (value: string) => value.replace(/[\s-]/g, '');

/** An authenticator code: six ASCII digits once spaces and dashes are removed. */
export const totpCodeSchema = z
  .string()
  .max(RAW_CODE_MAX_LENGTH)
  .transform(stripSeparators)
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your app'));

/**
 * A recovery code (`xxxx-xxxx-xx`, base32): ten letters a–z and digits 2–7, compared without
 * separators and case.
 */
export const recoveryCodeSchema = z
  .string()
  .max(RAW_CODE_MAX_LENGTH)
  .transform((value) => stripSeparators(value).toLowerCase())
  .pipe(z.string().regex(/^[a-z2-7]{10}$/, 'Enter a recovery code like abcd-efgh-23'));

/** `POST /auth/2fa/enable` and `/auth/2fa/step-up`. */
export const twoFactorCodeInputSchema = z.strictObject({ code: totpCodeSchema });
export type TwoFactorCodeInput = z.infer<typeof twoFactorCodeInputSchema>;

/** `POST /auth/2fa/verify`: the challenge after the password (or Google), one way or the other. */
export const twoFactorVerifySchema = z.union([
  z.strictObject({ code: totpCodeSchema }),
  z.strictObject({ recoveryCode: recoveryCodeSchema }),
]);
export type TwoFactorVerifyInput = z.infer<typeof twoFactorVerifySchema>;

/** `POST /auth/2fa/setup`: scan the QR (or type the key), then confirm a code to enable. */
export interface TwoFactorSetup {
  otpauthUri: string;
  /** Base32, for "can't scan?". Shown during setup only, never again after enabling. */
  secret: string;
  /** The otpauth URI as an SVG QR code, drawn by the API (no third-party QR service). */
  qrSvg: string;
}

/** `GET /auth/2fa`. */
export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}

/** Shown once (enable, regenerate); only hashes are kept. */
export interface RecoveryCodes {
  recoveryCodes: string[];
}

/** Login, Google sign-in and password reset answer this when the account has 2FA. */
export const TWO_FACTOR_NEXT = 'two-factor';
export interface TwoFactorPending {
  next: typeof TWO_FACTOR_NEXT;
}
