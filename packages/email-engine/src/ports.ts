import type { RenderedEmail, TemplateData, TemplateKey } from '@scheduler/email-templates';
import type { EpochMs } from '@scheduler/scheduling/time';

import type {
  EmailCategory,
  EmailEventType,
  EmailStatus,
  EventDetail,
  SuppressionReason,
  SuppressionScope,
} from './types';

export interface Clock {
  now(): EpochMs;
}

export interface NewEvent {
  type: EmailEventType;
  detail?: EventDetail | undefined;
}

export interface NewMessage {
  id: string;
  messageIdHdr: string;
  toEmail: string;
  toName: string | null;
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  subject: string;
  category: EmailCategory;
  templateKey: string;
  dedupeKey: string | null;
  status: Extract<EmailStatus, 'QUEUED' | 'SUPPRESSED'>;
  /** When delivery is due (now, or a delayed `sendAt`); the sweeper orders by it. */
  nextAttemptAt: EpochMs | null;
  htmlBody: string;
  textBody: string;
  icsMethod: 'REQUEST' | 'CANCEL' | null;
  icsBody: string | null;
  unsubscribeToken: string | null;
  bookingId: string | null;
  /** Phase 10 M6: the message this one resends. */
  resentFromId: string | null;
  /** Phase 10 M7: by recipient domain at enqueue; the mailer refines custom domains by MX. */
  providerGroup: string;
  /** Phase 10 M8: `htmlBody` was rewritten for open/click tracking (decided at enqueue). */
  trackingEnabled?: boolean | undefined;
  /** Phase 10 M8: the click targets the tracked hrefs point at (stored with the message). */
  links?: readonly { index: number; url: string }[] | undefined;
}

export interface MessageRef {
  id: string;
  status: EmailStatus;
}

/** A message the sweeper may re-enqueue. */
export interface SweepCandidate extends MessageRef {
  category: EmailCategory;
}

/** Columns a transition may set together with the status (never the status itself). */
export interface TransitionPatch {
  attempts?: number;
  nextAttemptAt?: EpochMs | null;
  firstAttemptAt?: EpochMs | null;
  sentAt?: EpochMs | null;
  lastResponse?: string | null;
  mxHost?: string | null;
  /** Phase 10 M7: refined from the MX host the message went to. */
  providerGroup?: string;
}

export interface TransitionRequest {
  id: string;
  from: readonly EmailStatus[];
  to: EmailStatus;
  at: EpochMs;
  event: NewEvent;
  patch?: TransitionPatch | undefined;
}

export interface SuppressionRecord {
  email: string;
  scope: SuppressionScope;
  reason: SuppressionReason;
}

/** A message as the mailer delivers it (M4). */
export interface DeliverableMessage {
  id: string;
  status: EmailStatus;
  messageIdHdr: string;
  toEmail: string;
  toName: string | null;
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  subject: string;
  category: EmailCategory;
  templateKey: string;
  htmlBody: string;
  textBody: string;
  icsMethod: string | null;
  icsBody: string | null;
  unsubscribeToken: string | null;
  attempts: number;
  firstAttemptAt: EpochMs | null;
  bookingId: string | null;
  /** Null without a booking (account mail) or when the booking was deleted. */
  bookingStatus:
    'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'RESCHEDULED' | 'DECLINED' | 'EXPIRED' | null;
  /** Phase 10 M10: warm-up caps count per provider group (set at enqueue). */
  providerGroup?: string | null | undefined;
  /** Phase 10 M10: the booking's start (epoch ms): a reminder after it is stale. */
  bookingStartAt?: number | null | undefined;
}

export type EmailIssue = 'BOUNCED' | 'COMPLAINED' | 'SUPPRESSED' | 'FAILED';

/**
 * A delivery problem settled in one transaction: the status change and its event, the
 * suppression (if any) and the booking's email-issue flag (only when the recipient is one of the
 * booking's attendees: the owner's own bounce does not flag the booking).
 */
export interface DeliveryProblem extends TransitionRequest {
  suppression?: NewSuppression | undefined;
  emailIssue?: EmailIssue | undefined;
}

export interface NewSuppression extends SuppressionRecord {
  sourceMessageId?: string | undefined;
  detail?: EventDetail | undefined;
}

/**
 * Persistence for the engine (Phase 7 D2: implemented by store/prisma-email-store.ts). Every
 * write that changes a message's status also writes its EmailEvent, in one transaction.
 */
export interface EmailStore {
  /** Inserts the message and its first event. Throws DedupeConflictError on a dedupe-key clash. */
  insertMessage(message: NewMessage, event: NewEvent): Promise<MessageRef>;
  findByDedupeKey(dedupeKey: string): Promise<MessageRef | null>;
  /**
   * Compare-and-set: moves the message to `to` only if its status is one of `from`. False when
   * another worker got there first (nothing is written then).
   */
  transition(request: TransitionRequest): Promise<boolean>;
  /** Timeline entry without a status change (REQUEUED, THROTTLED, UNSUBSCRIBED). Append-only. */
  appendEvent(messageId: string, event: NewEvent, at: EpochMs): Promise<void>;
  findSuppressions(email: string): Promise<SuppressionRecord[]>;
  /** Insert or replace the (email, scope) row. */
  saveSuppression(suppression: NewSuppression): Promise<void>;
  /** True when a row was removed. */
  deleteSuppression(email: string, scope: SuppressionScope): Promise<boolean>;
  /** QUEUED / DEFERRED messages due at or before `dueBefore`, oldest first. */
  findDue(dueBefore: EpochMs, limit: number): Promise<SweepCandidate[]>;
  /** SENDING messages not touched since `updatedBefore` (a worker probably died mid-send). */
  findStuckSending(updatedBefore: EpochMs, limit: number): Promise<SweepCandidate[]>;
  loadForDelivery(id: string): Promise<DeliverableMessage | null>;
  /** Moves `nextAttemptAt` without a status change (throttle, warm-up) and records the event. */
  postpone(id: string, nextAttemptAt: EpochMs, event: NewEvent, at: EpochMs): Promise<void>;
  /** Transition + suppression + booking flag, atomically. False when the transition lost. */
  applyDeliveryProblem(problem: DeliveryProblem): Promise<boolean>;
  /** Soft bounces (mailbox full) of `email` since `since`: three in 7 days suppress. */
  countSoftBounces(email: string, since: EpochMs): Promise<number>;
  /**
   * Cancels a booking's not-yet-sent messages of the given templates (QUEUED | DEFERRED →
   * CANCELLED, one event each). Returns how many were cancelled.
   */
  cancelPending(bookingId: string, templateKeys: readonly string[], at: EpochMs): Promise<number>;
  /** The message a bounce/complaint names by its Message-ID header (M5 fallback matching). */
  findByMessageIdHeader(messageIdHdr: string): Promise<MessageRef | null>;
  /** Phase 10 M6: the header section as sent (no body), for the message log. */
  saveRawHeaders(id: string, headers: string): Promise<void>;
}

export interface EmailQueue {
  /** Idempotent per message: a pending deliver job makes this a no-op. */
  enqueueDeliver(messageId: string, options: { priority: number; delayMs?: number }): Promise<void>;
  hasPendingDelivery(messageId: string): Promise<boolean>;
}

/** Whether a worker currently holds the per-message send lock (taken in M4). */
export interface SendLockProbe {
  isHeld(messageId: string): Promise<boolean>;
}

export interface TemplateRenderer {
  /** Validates (and applies defaults); throws TemplateDataError. */
  parse<K extends TemplateKey>(template: K, data: TemplateData<K>): unknown;
  /** Null: the caller chooses the category (`raw`). */
  categoryOf(template: TemplateKey): EmailCategory | null;
  render<K extends TemplateKey>(template: K, data: TemplateData<K>): Promise<RenderedEmail>;
}

/** pino-compatible. */
export interface EngineLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}
