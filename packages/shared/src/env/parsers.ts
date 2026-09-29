import { z } from 'zod';

/** `true|false|1|0`, case-insensitive. Never use `z.coerce.boolean()`: it turns "false" into true. */
export const booleanString = z.stringbool({ truthy: ['true', '1'], falsy: ['false', '0'] });

export const port = z.coerce.number().int().min(1).max(65_535);

export const logLevel = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

export const nodeEnv = z.enum(['development', 'test', 'production']);

export const httpUrl = z.url({ protocol: /^https?$/ });

export const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

export const redisUrl = z.url({ protocol: /^rediss?$/ });

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '');

/** Comma-separated http(s) URLs: trimmed, empties dropped, trailing slashes removed, at least one. */
export const csvUrls = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0),
  )
  .pipe(z.array(httpUrl.transform(withoutTrailingSlash)).min(1));

export const isHttps = (url: string) => url.startsWith('https://');
