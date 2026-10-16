import { z } from 'zod';

import { optional } from './parsers';

/**
 * Phase 11 M6: HMAC keys for the signed `/q/:token` links of a shared-availability snippet (API
 * only). Each token names the key version it was signed with; during a rotation the old key moves
 * to SNIPPET_SIGNING_SECRET_PREVIOUS (version − 1) and the version goes up by one, so links already
 * pasted into emails keep working until they expire.
 */
export const DEV_SNIPPET_SIGNING_SECRET = 'dev-only-snippet-signing-secret-never-use-in-prod';

const MIN_SECRET_LENGTH = 32;
const MAX_KEY_VERSION = 1000;
const secret = optional(z.string().min(MIN_SECRET_LENGTH));

export const snippetShape = {
  SNIPPET_SIGNING_SECRET: secret,
  SNIPPET_SIGNING_SECRET_PREVIOUS: secret,
  /** The version new links are signed with; the previous key verifies version − 1. */
  SNIPPET_SIGNING_KEY_VERSION: z.coerce.number().int().min(1).max(MAX_KEY_VERSION).default(1),
};

interface SnippetInput {
  NODE_ENV: string;
  SNIPPET_SIGNING_SECRET?: string | undefined;
  SNIPPET_SIGNING_SECRET_PREVIOUS?: string | undefined;
  SNIPPET_SIGNING_KEY_VERSION: number;
}

export function refineSnippets(env: SnippetInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV === 'production' && env.SNIPPET_SIGNING_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['SNIPPET_SIGNING_SECRET'],
      message: 'Required in production',
    });
  }
  if (env.SNIPPET_SIGNING_SECRET_PREVIOUS !== undefined && env.SNIPPET_SIGNING_KEY_VERSION < 2) {
    ctx.addIssue({
      code: 'custom',
      path: ['SNIPPET_SIGNING_KEY_VERSION'],
      message: 'Raise the version when a previous key is set (the previous key is version − 1)',
    });
  }
  if (
    env.SNIPPET_SIGNING_SECRET_PREVIOUS !== undefined &&
    env.SNIPPET_SIGNING_SECRET_PREVIOUS === env.SNIPPET_SIGNING_SECRET
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['SNIPPET_SIGNING_SECRET_PREVIOUS'],
      message: 'Must differ from SNIPPET_SIGNING_SECRET',
    });
  }
}

/** Outside production a fixed dev key. */
export const withSnippetDefault = <Env extends SnippetInput>(env: Env) => ({
  ...env,
  SNIPPET_SIGNING_SECRET: env.SNIPPET_SIGNING_SECRET ?? DEV_SNIPPET_SIGNING_SECRET,
});
