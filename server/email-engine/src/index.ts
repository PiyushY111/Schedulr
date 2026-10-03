// The engine API and the MailerPort. The Prisma store lives at its own entry point,
// `@scheduler/email-engine/store` (Phase 7 D2): only composition roots wire it.
export { MailerError } from './port';
export type {
  EmailAttachment,
  MailerCategory,
  MailerErrorOptions,
  MailerPort,
  OutboundEmail,
} from './port';

export { createSendEmail } from './send-email';
export type { SendEmail, SendEmailDeps, SendEmailInput, SendEmailResult } from './send-email';
export { canTransition, transition, TRANSITIONS } from './state-machine';
export type { TransitionOptions } from './state-machine';
export { isSuppressed, suppress, unsuppress } from './suppression';
export { CATEGORY_PRIORITY, suppressionBlocks } from './categories';
export { bookingDedupeKey } from './dedupe';
export type { DedupeAudience } from './dedupe';
export { createOutboxSweeper, STUCK_SENDING_MS, SWEEP_BATCH_SIZE, SWEEP_GRACE_MS } from './sweeper';
export type { OutboxSweeperDeps, SweepResult } from './sweeper';
export { createEmailQueue, createSendLockProbe, sendLockKey } from './queue';
export { templateRenderer } from './renderer';
export {
  CategoryMismatchError,
  DedupeConflictError,
  InvalidRecipientError,
  InvalidTransitionError,
  TemplateDataError,
} from './errors';
export type {
  Clock,
  EmailQueue,
  EmailStore,
  EngineLogger,
  MessageRef,
  NewEvent,
  NewMessage,
  NewSuppression,
  SendLockProbe,
  SuppressionRecord,
  SweepCandidate,
  TemplateRenderer,
  TransitionPatch,
  TransitionRequest,
} from './ports';
export { EMAIL_STATUSES } from './types';
export type {
  EmailCategory,
  EmailEventType,
  EmailStatus,
  EventDetail,
  SuppressionReason,
  SuppressionScope,
} from './types';
export { createUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribe-token';
export type { UnsubscribeClaims } from './unsubscribe-token';
export { buildMime, MimeBuildError } from './mime/build-message';
export type { MimeContext, MimeSource } from './mime/build-message';
export { decodeVerp, encodeVerp } from './verp';
export {
  recordBounce,
  recordComplaint,
  recordFailure,
  recordSuppressed,
  SOFT_BOUNCE_LIMIT,
  SOFT_BOUNCE_WINDOW_MS,
} from './bounce/record-problem';
export type { BounceKind } from './bounce/record-problem';
export type { DeliverableMessage, DeliveryProblem, EmailIssue } from './ports';
export { replacesSuppression } from './suppression';
export { bounceKindOf } from './bounce/bounce-kind';
export { handleInbound } from './bounce/handle-inbound';
export type { InboundOutcome, InboundTarget } from './bounce/handle-inbound';
export { parseDeliveryStatus, parseFeedbackReport, readInbound } from './bounce/parse-reports';
export type { DsnAction, DsnRecipient, InboundReport, OriginalRef } from './bounce/parse-reports';
export { CATEGORY_FROM_PORT, createEngineMailer } from './adapters/engine-mailer';
export type { TemplateData, TemplateKey } from '@scheduler/email-templates';
