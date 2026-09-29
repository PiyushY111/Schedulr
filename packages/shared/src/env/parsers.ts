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

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** Optional var where blank (`KEY=` in .env) counts as unset. */
export const optional = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess(blankToUndefined, schema.optional());

export const positiveInt = z.coerce.number().int().min(1);

/** RFC 6265 cookie-name token. */
export const cookieName = z
  .string()
  .regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/, 'Must be a valid cookie name');

const MAILBOX = /^(?:"[^"]+"|[^<>"]*[^\s<>"])\s*<([^\s<>]+)>$/;

/** `Name <address>`; the display name may be quoted. */
export const mailbox = z
  .string()
  .trim()
  .refine(
    (value) => z.email().safeParse(MAILBOX.exec(value)?.[1]).success,
    'Must look like "Name <address@example.com>"',
  );

/** Domain of an already-validated mailbox: `Name <a@example.com>` → `example.com`. */
export const mailboxDomain = (value: string) =>
  value.slice(value.lastIndexOf('@') + 1, -1).toLowerCase();
