import { z } from 'zod';

const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value));

const envSchema = z.object({
  VITE_API_URL: z.string().default('/api/v1'),
  /** Phase 8 M10: who runs this site and how to reach them (privacy policy and terms). */
  VITE_OPERATOR_NAME: optionalText,
  VITE_CONTACT_EMAIL: optionalText.pipe(z.email().optional()),
  /** Phase 12 M5: the embed site (framable booking pages) for the share preview; default: this site. */
  VITE_EMBED_ORIGIN: optionalText.pipe(z.url().optional()),
});

function parseEnv() {
  const result = envSchema.safeParse(import.meta.env);
  if (!result.success) {
    throw new Error(`Invalid web client environment configuration: ${result.error.message}`);
  }
  return result.data;
}

export const env = parseEnv();
