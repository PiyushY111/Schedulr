/** Lifetime of each emailed token. M5 issues tokens with these; auth emails state them. */
export const AUTH_TOKEN_TTL_MINUTES = {
  EMAIL_VERIFY: 24 * 60,
  PASSWORD_RESET: 30,
  EMAIL_CHANGE: 24 * 60,
} as const;

export type AuthTokenPurpose = keyof typeof AUTH_TOKEN_TTL_MINUTES;
