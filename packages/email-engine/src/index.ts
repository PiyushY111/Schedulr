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
export { createEmailQueue, createReminderQueue, createSendLockProbe, sendLockKey } from './queue';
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
export { feedbackId, listUnsubscribeHeaders, singleLine } from './mime/headers';
export { headerBlockOf } from './mime/header-block';
export { isSampleTemplate, renderSample, SAMPLE_TEMPLATES } from './samples';
export { PROVIDER_GROUPS, providerGroupOf } from './stats/provider-group';
export type { ProviderGroup } from './stats/provider-group';
export { ALERT_THRESHOLDS, evaluateAlertRules, NO_SIGNALS } from './alerts/rules';
export type { AlertFinding, AlertSeverity, AlertSignals } from './alerts/rules';
export { ALERT_COOLDOWN_MS, CLEAN_RUNS_TO_RESOLVE, planAlerts } from './alerts/plan';
export type { AlertPlan, LastNotified, OpenAlert } from './alerts/plan';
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
export { planReminders, REMINDER_MIN_LEAD_MS } from './reminders/plan-reminders';
export type {
  ReminderAudience,
  ReminderBooking,
  ReminderPlan,
  ReminderSettings,
} from './reminders/plan-reminders';
export { parseReminderJobId, reminderJobId } from './reminders/reminder-job-id';
export { followUpJobId, parseFollowUpJobId, planFollowUp } from './reminders/plan-follow-up';
export type { FollowUpKey, FollowUpPlan } from './reminders/plan-follow-up';
export type { ReminderKey } from './reminders/reminder-job-id';
export {
  createReminderScheduler,
  RECOVER_BATCH,
  RECOVER_GRACE_MS,
} from './reminders/reminder-scheduler';
export type {
  FollowUpJobData,
  NewScheduledReminder,
  RecoverResult,
  ReminderJobData,
  ReminderQueue,
  ReminderScheduler,
  ReminderStore,
  ScheduledReminder,
} from './reminders/reminder-scheduler';
export { describeLeadTime } from '@scheduler/email-templates';
// The sample set for `mailer cli send-samples` (M9 deliverability checks).
export {
  categoryOf,
  fixtures as templateFixtures,
  TEMPLATE_KEYS,
} from '@scheduler/email-templates';
export {
  buildDnsRecords,
  dkimRecordName,
  dkimTxtValue,
  dmarcRecordName,
  reportAddresses,
  reverseDnsName,
  splitTxt,
  TXT_STRING_MAX,
} from './domain/dns-records';
export type {
  DkimPublicKey,
  DmarcPolicy,
  DnsRecord,
  DomainRecordsInput,
} from './domain/dns-records';
export { checkDomain, checkDkim, DMARC_NONE_GRACE_DAYS, overallStatus } from './domain/dns-check';
export type {
  CheckDeps,
  CheckName,
  CheckResult,
  CheckStatus,
  DkimKeyToCheck,
  DnsResolve,
  DomainCheckInput,
  SpfEvaluator,
} from './domain/dns-check';
export { createTemplateCustomizer } from './customization/customizer';
export type { Customization, TemplateCustomizer, TemplateLookup } from './customization/customizer';
export { createEmailTracker, TRACKABLE_CATEGORIES } from './tracking/tracker';
export type { EmailTracker, TrackableCategory, TrackingPolicy } from './tracking/tracker';
export {
  dkimKeyAad,
  ed25519PublicKey,
  generateRsaDkimKeyPair,
  RSA_MODULUS_BITS,
} from './dkim/key-pair';
export type { DkimKeyPair } from './dkim/key-pair';
export {
  canCancelRotation,
  MIN_VERIFYING_RESOLVERS,
  nextSelector,
  planRotation,
  RETIRE_AFTER_MS,
  startRotationCheck,
  verifiedEverywhere,
} from './dkim/rotation';
export type { DkimKeyStatus, RotationKey, RotationStep } from './dkim/rotation';
export { countSpfLookups, SPF_LOOKUP_LIMIT } from './domain/spf-lookups';
export {
  checkMtaSts,
  checkTlsRpt,
  MTA_STS_DEFAULT_MAX_AGE,
  MTA_STS_MODES,
  mtaStsPolicyUrl,
  MtaStsFetchError,
  mxPatternMatches,
  parseMtaStsPolicy,
  renderMtaStsPolicy,
} from './domain/mta-sts';
export type { MtaStsDeps, MtaStsMode, MtaStsPolicy } from './domain/mta-sts';
export {
  blocklistChecks,
  checkBlocklists,
  DNSBL_ZONES,
  dnsblQueryName,
  interpretDnsbl,
} from './domain/blocklists';
export type { BlocklistResult, BlocklistStatus, ResolveA } from './domain/blocklists';
export { DMARC_LIMITS, extractDmarcXml } from './dmarc/extract';
export type { ExtractedReport } from './dmarc/extract';
export { DmarcReportError } from './dmarc/errors';
export { parseDmarcReport } from './dmarc/parse';
export type { DmarcAggregateReport, DmarcPublishedPolicy, DmarcRow } from './dmarc/parse';
export { readZipXml } from './dmarc/zip';
export type { ArchiveLimits } from './dmarc/zip';
export { admitWarmup, isStaleReminder, NON_TRANSACTIONAL_SHARE } from './warmup/admit';
export type { WarmupDecision } from './warmup/admit';
export {
  capForDay,
  deferUntil,
  warmupCounterDay,
  warmupCounterKey,
  warmupDay,
} from './warmup/schedule';
