import { z } from 'zod';

import { passwordSchema } from './password';
import { usernameSchema } from './username';

/** RFC 5321 path limit. */
const EMAIL_MAX_LENGTH = 254;
const NAME_MAX_LENGTH = 80;
/** Login never enforces the policy (old passwords stay valid), only a DoS-safe upper bound. */
const LOGIN_PASSWORD_MAX_LENGTH = 128;

/**
 * Asks the runtime's tz database. Not `Intl.supportedValuesOf('timeZone')`: that lists only
 * canonical ICU ids (e.g. `Asia/Calcutta`), so it rejects current names like `Asia/Kolkata`.
 */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Trimmed and lowercased; the same normalisation is used for lookups and lockout keys. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH)
  .pipe(z.email('Enter a valid email address'));

/**
 * IANA ids as written in the tz database ("Asia/Kolkata", "Etc/GMT+5"): rejects the lowercase
 * and UTC-offset forms that Intl also accepts but other date libraries do not.
 */
const TIME_ZONE_FORMAT = /^(?:UTC|[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*)$/;

export const timeZoneSchema = z
  .string()
  .max(64)
  .regex(TIME_ZONE_FORMAT, 'Must be an IANA time zone')
  .refine(isTimeZone, 'Must be an IANA time zone');

/** C0/C1 control characters and bidi overrides/isolates: header injection and name spoofing. */
const UNSAFE_NAME_CHARS = /[\p{Cc}‪-‮⁦-⁩]/u;

/** A person's display name: 1–80 characters, trimmed, any script or emoji, no control chars. */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(NAME_MAX_LENGTH)
  .refine((name) => !UNSAFE_NAME_CHARS.test(name), 'Remove control characters');

export const signupSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
  name: displayNameSchema,
  username: usernameSchema,
  timeZone: timeZoneSchema,
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(LOGIN_PASSWORD_MAX_LENGTH),
});

/** `POST /auth/reauth` (Phase 8 M3): the signed-in owner's password, before a sensitive change. */
export const reauthSchema = z.strictObject({
  password: z.string().min(1, 'Enter your password').max(LOGIN_PASSWORD_MAX_LENGTH),
});
export type ReauthInput = z.infer<typeof reauthSchema>;

/** Emailed tokens travel in POST bodies (never GET), so link scanners cannot consume them. */
const emailedTokenSchema = z.string().min(1).max(128);

export const verifyEmailSchema = z.strictObject({ token: emailedTokenSchema });

export const forgotPasswordSchema = z.strictObject({ email: emailSchema });

export const resetPasswordSchema = z.strictObject({
  token: emailedTokenSchema,
  password: passwordSchema,
});

/** The signed-in user as the API returns it. Never carries password hashes or Google ids. */
export const meSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  emailVerified: z.boolean(),
  name: z.string(),
  username: z.string(),
  bio: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  timeZone: z.string(),
  locale: z.string(),
  weekStart: z.enum(['MONDAY', 'SUNDAY']),
  timeFormat: z.enum(['H12', 'H24']),
  hasPassword: z.boolean(),
  googleLinked: z.boolean(),
  /** F01: two-factor sign-in is on. */
  twoFactorEnabled: z.boolean(),
  /** F01: when the account was created (the 2FA nudge waits a week). */
  createdAt: z.iso.datetime(),
  /** Multi-user: the operator (sees the Email section). */
  isAdmin: z.boolean(),
  /** Phase 13: a CO_HOST manages only their own calendars and availability. */
  role: z.enum(['OWNER', 'CO_HOST']),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type Me = z.infer<typeof meSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
