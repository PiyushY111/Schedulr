import type { RequestHandler } from 'express';
import { z } from 'zod';

import { ValidationError } from '../lib/errors';

export interface RequestSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

const PARTS = ['params', 'query', 'body'] as const;

/**
 * Flat per-field messages (simple forms) plus every issue with its full path: nested fields such
 * as `window.end` would otherwise be collapsed onto `window`.
 */
export const validationDetails = (error: z.ZodError) => ({
  ...z.flattenError(error),
  issues: error.issues.map(({ path, message }) => ({ path, message })),
});

/**
 * Parses request parts with Zod and stores the results on `req.valid`.
 * Express 5 makes `req.query` a getter, so parsed values never overwrite the originals.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    const valid: Express.Request['valid'] = {};
    const errors: Record<string, unknown> = {};

    for (const part of PARTS) {
      const schema = schemas[part];
      if (schema === undefined) continue;
      const result = schema.safeParse(req[part]);
      if (result.success) valid[part] = result.data;
      else errors[part] = validationDetails(result.error);
    }

    if (Object.keys(errors).length > 0) {
      next(new ValidationError('Invalid request', { details: errors }));
      return;
    }
    req.valid = valid;
    next();
  };
}
