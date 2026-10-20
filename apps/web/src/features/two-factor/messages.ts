import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';

interface InvalidCodeDetails {
  checkClock?: boolean;
}

/** F01 errors in words; the rest fall through to the app-wide messages. */
export function twoFactorErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return formErrorMessage(error);
  switch (error.code) {
    case 'TWO_FACTOR_INVALID':
      return (error.details as InvalidCodeDetails | undefined)?.checkClock === true
        ? "That code is not right. Check that your phone's time is set automatically, then try the newest code."
        : 'That code is not right. Try the newest code from your app.';
    case 'TWO_FACTOR_CHALLENGE_EXPIRED':
      return 'This sign-in expired. Sign in again.';
    case 'TWO_FACTOR_SETUP_EXPIRED':
      return 'Setup took too long. Start again to get a new QR code.';
    default:
      return formErrorMessage(error);
  }
}
