import { z } from 'zod';

import { emailSchema } from './auth';
import { passwordSchema } from './password';

/** Bounded like login: never policy-checked, since it is the existing password. */
const currentPasswordSchema = z.string().min(1).max(128);

/** `currentPassword` is required by the API when the owner already has a password. */
export const changePasswordSchema = z.strictObject({
  currentPassword: currentPasswordSchema.optional(),
  newPassword: passwordSchema,
});

export const changeEmailSchema = z.strictObject({
  newEmail: emailSchema,
  currentPassword: currentPasswordSchema.optional(),
});

export const confirmEmailChangeSchema = z.strictObject({ token: z.string().min(1).max(128) });

/** Multi-user: the username, typed again, confirms the account deletion (compared ignoring case). */
export const deleteAccountSchema = z.strictObject({ username: z.string().trim().min(1).max(64) });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
