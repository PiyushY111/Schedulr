import { InvalidTransitionError } from '../errors';
import type { Clock, EmailStore } from '../ports';
import { canTransition } from '../state-machine';
import type { EmailStatus, EventDetail } from '../types';

const DAY_MS = 86_400_000;
/** Mailbox full this often within a week means the mailbox is abandoned. */
export const SOFT_BOUNCE_LIMIT = 3;
export const SOFT_BOUNCE_WINDOW_MS = 7 * DAY_MS;

export type BounceKind = 'hard' | 'soft' | 'policy';

interface ProblemDeps {
  store: EmailStore;
  clock: Clock;
}

interface MessageTarget {
  messageId: string;
  toEmail: string;
  /** Statuses the message may be in now. */
  from: readonly EmailStatus[];
  detail?: EventDetail | undefined;
}

function assertAllowed(from: readonly EmailStatus[], to: EmailStatus) {
  for (const status of from)
    if (!canTransition(status, to)) throw new InvalidTransitionError(status, to);
}

/**
 * A bounce (sync 5xx in M4, async DSN in M5): BOUNCED, the booking flagged, and the address
 * suppressed when the bounce is hard — or soft for the third time in a week. Policy bounces
 * (spam, auth, blocklist) are about us, so they never suppress. Idempotent: a second report of
 * the same bounce finds the message already BOUNCED and changes nothing.
 */
export async function recordBounce(
  { store, clock }: ProblemDeps,
  { messageId, toEmail, from, detail, bounce }: MessageTarget & { bounce: BounceKind },
): Promise<boolean> {
  assertAllowed(from, 'BOUNCED');
  const at = clock.now();
  const softLimitReached =
    bounce === 'soft' &&
    (await store.countSoftBounces(toEmail, at - SOFT_BOUNCE_WINDOW_MS)) + 1 >= SOFT_BOUNCE_LIMIT;
  const suppress = bounce === 'hard' || softLimitReached;
  return store.applyDeliveryProblem({
    id: messageId,
    from,
    to: 'BOUNCED',
    at,
    event: {
      type: from.includes('SENT') ? 'BOUNCED_ASYNC' : 'BOUNCED_SYNC',
      detail: { ...detail, bounce },
    },
    emailIssue: 'BOUNCED',
    suppression: suppress
      ? {
          email: toEmail,
          scope: 'ALL',
          reason: 'HARD_BOUNCE',
          sourceMessageId: messageId,
          detail: { bounce },
        }
      : undefined,
  });
}

/** A spam complaint (ARF abuse/fraud): COMPLAINED, everything to the address stopped. */
export async function recordComplaint(
  { store, clock }: ProblemDeps,
  { messageId, toEmail, detail }: Omit<MessageTarget, 'from'>,
): Promise<boolean> {
  return store.applyDeliveryProblem({
    id: messageId,
    from: ['SENT'],
    to: 'COMPLAINED',
    at: clock.now(),
    event: { type: 'COMPLAINED', detail },
    emailIssue: 'COMPLAINED',
    suppression: { email: toEmail, scope: 'ALL', reason: 'COMPLAINT', sourceMessageId: messageId },
  });
}

/** Gave up (72 h window over, null MX, local error): FAILED, flagged like a bounce. */
export async function recordFailure(
  { store, clock }: ProblemDeps,
  { messageId, from, detail }: Omit<MessageTarget, 'toEmail'>,
): Promise<boolean> {
  assertAllowed(from, 'FAILED');
  return store.applyDeliveryProblem({
    id: messageId,
    from,
    to: 'FAILED',
    at: clock.now(),
    event: { type: 'FAILED', detail },
    emailIssue: 'FAILED',
  });
}

/** Suppressed after it was queued (address suppressed since): SUPPRESSED, booking flagged. */
export async function recordSuppressed(
  { store, clock }: ProblemDeps,
  { messageId, from, detail }: Omit<MessageTarget, 'toEmail'>,
): Promise<boolean> {
  assertAllowed(from, 'SUPPRESSED');
  return store.applyDeliveryProblem({
    id: messageId,
    from,
    to: 'SUPPRESSED',
    at: clock.now(),
    event: { type: 'SUPPRESSED', detail },
    emailIssue: 'SUPPRESSED',
  });
}
