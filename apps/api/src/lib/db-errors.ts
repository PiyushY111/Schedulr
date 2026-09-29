import { Prisma } from '@scheduler/db';

import { AppError, ConflictError, ValidationError } from './errors';
import type { Logger } from './logger';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const EXCLUSION_VIOLATION = '23P01';
const CHECK_VIOLATION = '23514';

/** Exclusion constraints that mean "these time ranges overlap" (bookings get their own later). */
const RANGE_OVERLAP_CONSTRAINTS = new Set(['availability_rules_no_overlap']);

interface DriverCause {
  originalCode?: string;
  originalMessage?: string;
  constraint?: { index?: string; name?: string; fields?: string[] };
}

/** The Postgres SQLSTATE and constraint behind a Prisma error (driver adapter shape). */
function postgresCause(error: unknown): DriverCause | undefined {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) &&
    !(error instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return undefined;
  }
  const meta = (error as { meta?: { driverAdapterError?: { cause?: DriverCause } } }).meta;
  return meta?.driverAdapterError?.cause;
}

const constraintName = (cause: DriverCause) =>
  cause.constraint?.index ??
  cause.constraint?.name ??
  /constraint "([^"]+)"/.exec(cause.originalMessage ?? '')?.[1] ??
  cause.constraint?.fields?.join(',');

/**
 * The database constraint behind a translated error, for services that turn it into a domain
 * error (e.g. a slug clash → a field error). Never sent to clients: internal names stay here.
 */
export function dbConstraintOf(error: unknown): string | undefined {
  if (!(error instanceof AppError)) return undefined;
  const cause = postgresCause(error.cause);
  return cause === undefined ? undefined : constraintName(cause);
}

/**
 * Maps database rule violations to the API's typed errors; anything else is returned as is.
 * Use in repositories: `catch (error) { throw translateDbError(error, logger) }`.
 */
export function translateDbError(error: unknown, logger?: Logger): unknown {
  const cause = postgresCause(error);
  const code = cause?.originalCode;
  if (cause === undefined || code === undefined) return error;
  const constraint = constraintName(cause);

  switch (code) {
    case UNIQUE_VIOLATION:
      return new ConflictError('This already exists', { cause: error });
    case EXCLUSION_VIOLATION:
      return constraint !== undefined && RANGE_OVERLAP_CONSTRAINTS.has(constraint)
        ? new ValidationError('These time ranges overlap', {
            details: { overlap: true },
            cause: error,
          })
        : new ConflictError('This conflicts with an existing entry', { cause: error });
    case FOREIGN_KEY_VIOLATION:
      return new ValidationError('This refers to something that does not exist', { cause: error });
    case CHECK_VIOLATION:
      // The shared Zod schemas should reject this first: reaching the database is a bug.
      logger?.error({ err: error, constraint }, 'Database check constraint rejected a write');
      return new ValidationError('Invalid data', { cause: error });
    default:
      return error;
  }
}
