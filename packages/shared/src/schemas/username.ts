import { z } from 'zod';

import { isReservedUsername } from '../constants/reserved-usernames';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/** Same rule as the `users_username_format` check constraint (migration *_single_owner_index). */
const USERNAME_FORMAT = /^[a-z0-9](?:[a-z0-9]|-(?!-))*[a-z0-9]$/;

/** Trimmed + lowercased, 3–30 of a-z 0-9 and single hyphens, not reserved. Shared by web + API. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN_LENGTH, `Use at least ${String(USERNAME_MIN_LENGTH)} characters`)
  .max(USERNAME_MAX_LENGTH, `Use at most ${String(USERNAME_MAX_LENGTH)} characters`)
  .regex(USERNAME_FORMAT, 'Use letters, numbers and single hyphens, not at the start or end')
  .refine((username) => !isReservedUsername(username), 'This username is reserved');

/** Trim + lowercase, the form usernames are stored and compared in. */
export const normaliseUsername = (username: string): string => username.trim().toLowerCase();
