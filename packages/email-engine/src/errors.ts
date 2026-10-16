import type { EmailCategory, EmailStatus } from './types';

export { TemplateDataError } from '@scheduler/email-templates';

/** A state change the state machine does not allow: a bug in the caller. */
export class InvalidTransitionError extends Error {
  override readonly name = 'InvalidTransitionError';

  constructor(
    readonly from: EmailStatus,
    readonly to: EmailStatus,
  ) {
    super(`Email status cannot move from ${from} to ${to}`);
  }
}

/** The caller's category disagrees with the template registry: a bug in the caller. */
export class CategoryMismatchError extends Error {
  override readonly name = 'CategoryMismatchError';

  constructor(template: string, expected: EmailCategory, given: EmailCategory) {
    super(`Template "${template}" is ${expected} mail, not ${given}`);
  }
}

/** The recipient address is not a valid email address. */
export class InvalidRecipientError extends Error {
  override readonly name = 'InvalidRecipientError';

  constructor() {
    super('Recipient is not a valid email address');
  }
}

/** Thrown by an EmailStore when another message already holds the dedupe key (a lost race). */
export class DedupeConflictError extends Error {
  override readonly name = 'DedupeConflictError';

  constructor(
    readonly dedupeKey: string,
    options?: ErrorOptions,
  ) {
    super(`An email with dedupe key "${dedupeKey}" already exists`, options);
  }
}
