import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { z, ZodError } from 'zod';

import { apiFailure, ErrorCode } from '@scheduler/shared';

import { AppError, ValidationError } from '../lib/errors';

const GENERIC_MESSAGE = 'Something went wrong';

interface BodyParserError {
  type: string;
  status?: number;
}

const isBodyParserError = (error: unknown): error is BodyParserError =>
  typeof error === 'object' && error !== null && 'type' in error && typeof error.type === 'string';

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new ValidationError('Invalid request', { details: z.flattenError(error), cause: error });
  }
  if (isBodyParserError(error)) {
    if (error.type === 'entity.parse.failed')
      return new ValidationError('Malformed JSON body', { cause: error });
    if (error.type === 'entity.too.large') {
      return new AppError(ErrorCode.VALIDATION_FAILED, 413, 'Request body too large', {
        cause: error,
      });
    }
  }
  return new AppError(ErrorCode.INTERNAL, 500, GENERIC_MESSAGE, { cause: error });
}

/** Renders every error as the API failure envelope; logs 4xx as warn and 5xx with the stack. */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const appError = toAppError(error);
    const log = (req.log as Logger | undefined) ?? logger;
    if (appError.status >= 500)
      log.error({ err: error, requestId: req.requestId }, appError.message);
    else log.warn({ code: appError.code, requestId: req.requestId }, appError.message);

    res.set(appError.headers);
    res.status(appError.status).json(
      apiFailure({
        code: appError.code,
        message: appError.expose ? appError.message : GENERIC_MESSAGE,
        requestId: req.requestId,
        ...(appError.expose && appError.details !== undefined ? { details: appError.details } : {}),
      }),
    );
  };
}
