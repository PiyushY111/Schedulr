import { z } from 'zod';

const envSchema = z.object({
  VITE_API_URL: z.string().default('/api/v1'),
});

function parseEnv() {
  const result = envSchema.safeParse(import.meta.env);
  if (!result.success) {
    throw new Error(`Invalid web client environment configuration: ${result.error.message}`);
  }
  return result.data;
}

export const env = parseEnv();
