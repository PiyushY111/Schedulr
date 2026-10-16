import type { z } from 'zod';

type EnvSource = Readonly<Record<string, string | undefined>>;

export interface EnvIssue {
  key: string;
  message: string;
}

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';

  constructor(readonly issues: readonly EnvIssue[]) {
    super(
      `Invalid environment:\n${issues.map(({ key, message }) => `  - ${key}: ${message}`).join('\n')}`,
    );
  }
}

const ROOT_KEY = '(root)';

function toEnvIssue(issue: z.core.$ZodIssue, source: EnvSource): EnvIssue {
  const [first, ...rest] = issue.path;
  if (first === undefined) return { key: ROOT_KEY, message: issue.message };

  const key = String(first);
  if (issue.code === 'invalid_type' && source[key] === undefined)
    return { key, message: 'Required' };

  // Keep the env var as the key; point at list items (e.g. CORS_ORIGINS[1]) in the message.
  const location = rest.length > 0 ? `[${rest.map(String).join('.')}] ` : '';
  return { key, message: `${location}${issue.message}` };
}

/**
 * Validates environment variables against a schema. The only place in the repo that reads
 * `process.env` (enforced by ESLint `n/no-process-env`). Reports every problem at once.
 */
export function loadEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: EnvSource = process.env,
): Readonly<z.infer<Schema>> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(result.error.issues.map((issue) => toEnvIssue(issue, source)));
  }
  return Object.freeze(result.data);
}
