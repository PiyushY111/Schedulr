import { z } from 'zod';

import {
  DEV_TOKEN_ENCRYPTION_KEY_ID,
  DEV_TOKEN_ENCRYPTION_KEYS,
  KeyringError,
  parseKeyring,
} from '../crypto';

import { optional } from './parsers';

/** OAuth token encryption keys (Phase 5), read by the API and the worker. */
export const tokenKeysShape = {
  /** `1:<base64 32 bytes>,2:<…>`; generate each with `openssl rand -base64 32`. */
  TOKEN_ENCRYPTION_KEYS: optional(z.string()),
  /** The key new tokens are encrypted with; older ids still decrypt. */
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID: optional(z.coerce.number().int().positive()),
};

interface TokenKeysInput {
  NODE_ENV: string;
  TOKEN_ENCRYPTION_KEYS?: string | undefined;
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID?: number | undefined;
}

const PATH = ['TOKEN_ENCRYPTION_KEYS'];

/** Production must bring its own keys; everywhere the keyring must parse. */
export function refineTokenKeys(env: TokenKeysInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV === 'production') {
    if (env.TOKEN_ENCRYPTION_KEYS === undefined) {
      ctx.addIssue({ code: 'custom', path: PATH, message: 'Required in production' });
      return;
    }
    if (env.TOKEN_ENCRYPTION_KEYS.includes(DEV_TOKEN_ENCRYPTION_KEYS.split(':')[1] ?? '')) {
      ctx.addIssue({
        code: 'custom',
        path: PATH,
        message: 'Must not use the development key in production',
      });
      return;
    }
  }
  try {
    parseKeyring(
      env.TOKEN_ENCRYPTION_KEYS ?? DEV_TOKEN_ENCRYPTION_KEYS,
      env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID ?? DEV_TOKEN_ENCRYPTION_KEY_ID,
    );
  } catch (error) {
    if (!(error instanceof KeyringError)) throw error;
    ctx.addIssue({ code: 'custom', path: PATH, message: error.message });
  }
}

/** Outside production, missing keys mean the dev keyring. */
export const withTokenKeyDefaults = <Env extends TokenKeysInput>(env: Env) => ({
  ...env,
  TOKEN_ENCRYPTION_KEYS: env.TOKEN_ENCRYPTION_KEYS ?? DEV_TOKEN_ENCRYPTION_KEYS,
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID: env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID ?? DEV_TOKEN_ENCRYPTION_KEY_ID,
});
