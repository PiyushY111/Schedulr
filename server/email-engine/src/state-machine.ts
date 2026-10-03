import { InvalidTransitionError } from './errors';
import type { Clock, EmailStore, TransitionPatch } from './ports';
import type { EmailEventType, EmailStatus, EventDetail } from './types';

/**
 * Every allowed status change (Phase 7 M1). BOUNCED, COMPLAINED, FAILED, SUPPRESSED and
 * CANCELLED are terminal; SENT is final for delivery but can still learn of a bounce/complaint.
 */
export const TRANSITIONS: Readonly<Record<EmailStatus, readonly EmailStatus[]>> = {
  QUEUED: ['SENDING', 'SUPPRESSED', 'CANCELLED'],
  // → QUEUED: the sweeper recovering a send whose worker died (lock expired).
  SENDING: ['SENT', 'DEFERRED', 'BOUNCED', 'FAILED', 'QUEUED'],
  DEFERRED: ['SENDING', 'FAILED', 'CANCELLED', 'SUPPRESSED'],
  SENT: ['BOUNCED', 'COMPLAINED'],
  BOUNCED: [],
  COMPLAINED: [],
  FAILED: [],
  SUPPRESSED: [],
  CANCELLED: [],
};

export const canTransition = (from: EmailStatus, to: EmailStatus): boolean =>
  TRANSITIONS[from].includes(to);

/** The timeline event a transition writes unless the caller names one. */
function defaultEvent(from: readonly EmailStatus[], to: EmailStatus): EmailEventType {
  switch (to) {
    case 'QUEUED':
      return 'REQUEUED';
    case 'BOUNCED':
      return from.includes('SENT') ? 'BOUNCED_ASYNC' : 'BOUNCED_SYNC';
    default:
      return to;
  }
}

export interface TransitionOptions {
  event?: EmailEventType;
  detail?: EventDetail;
  patch?: TransitionPatch;
}

/**
 * Moves message `id` from any of `from` to `to` and records one EmailEvent, atomically. Returns
 * false when the message was no longer in `from` (another worker won): the caller stops.
 */
export async function transition(
  deps: { store: EmailStore; clock: Clock },
  id: string,
  from: readonly EmailStatus[],
  to: EmailStatus,
  { event, detail, patch }: TransitionOptions = {},
): Promise<boolean> {
  for (const status of from) {
    if (!canTransition(status, to)) throw new InvalidTransitionError(status, to);
  }
  return deps.store.transition({
    id,
    from,
    to,
    at: deps.clock.now(),
    event: { type: event ?? defaultEvent(from, to), detail },
    patch,
  });
}
