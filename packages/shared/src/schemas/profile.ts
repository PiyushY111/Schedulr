import { z } from 'zod';

import { isReservedUsername } from '../constants/reserved-usernames';

import { displayNameSchema, timeZoneSchema } from './auth';
import {
  normaliseUsername,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  usernameSchema,
} from './username';

export const BIO_MAX_LENGTH = 500;
/** Supported UI locales. Phase 15 adds `hi`. */
export const LOCALES = ['en'] as const;
export const WEEK_STARTS = ['MONDAY', 'SUNDAY'] as const;
export const TIME_FORMATS = ['H12', 'H24'] as const;

const USERNAME_FORMAT = /^[a-z0-9](?:[a-z0-9]|-(?!-))*[a-z0-9]$/;

export type UsernameIssue = 'length' | 'format' | 'reserved';

/** Why a username is unusable (before checking whether it is taken), or undefined if it is fine. */
export function usernameIssue(raw: string): UsernameIssue | undefined {
  const username = normaliseUsername(raw);
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return 'length';
  }
  if (!USERNAME_FORMAT.test(username)) return 'format';
  if (isReservedUsername(username)) return 'reserved';
  return undefined;
}

/** Control characters other than tab/newline/CR (`\p{Cc}`), and bidi overrides/isolates. */
const UNSAFE_BIO_CHARS = /(?![\t\n\r])[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

/** Plain text (rendered escaped); blank clears it. */
const bioSchema = z
  .string()
  .trim()
  .max(BIO_MAX_LENGTH)
  .refine((bio) => !UNSAFE_BIO_CHARS.test(bio), 'Remove control characters')
  .transform((bio) => (bio.length === 0 ? null : bio))
  .nullable();

const atLeastOneField = (value: object) => Object.keys(value).length > 0;

export const profileUpdateSchema = z
  .strictObject({
    name: displayNameSchema.optional(),
    bio: bioSchema.optional(),
    username: usernameSchema.optional(),
  })
  .refine(atLeastOneField, 'Change at least one field');

export const preferencesUpdateSchema = z
  .strictObject({
    timeZone: timeZoneSchema.optional(),
    locale: z.enum(LOCALES).optional(),
    weekStart: z.enum(WEEK_STARTS).optional(),
    timeFormat: z.enum(TIME_FORMATS).optional(),
  })
  .refine(atLeastOneField, 'Change at least one field');

export const usernameAvailabilityQuerySchema = z.strictObject({ username: z.string().max(64) });

/** Everything a visitor may see about the owner. No email, no id. */
export const publicProfileSchema = z.strictObject({
  username: z.string(),
  name: z.string(),
  bio: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  timeZone: z.string(),
});

/** Cloudinary's upload response, forwarded by the browser to prove the upload happened. */
export const avatarCompleteSchema = z.strictObject({
  publicId: z.string().min(1).max(255),
  version: z.int().positive(),
  signature: z.string().regex(/^[\da-f]{40,128}$/),
});

export type AvatarComplete = z.infer<typeof avatarCompleteSchema>;
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
export type PreferencesUpdate = z.infer<typeof preferencesUpdateSchema>;
export type PublicProfile = z.infer<typeof publicProfileSchema>;
