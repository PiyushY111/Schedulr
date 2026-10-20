import { generateRsaDkimKeyPair } from '@scheduler/email-engine';
import { createDateHolidaysProvider, createGoogleIdentityClient } from '@scheduler/integrations';
import type { GoogleIdentityClient } from '@scheduler/integrations';
import {
  enqueueBookingEmail,
  enqueueDomainCheck,
  enqueueHoldExpire,
  enqueuePollEmail,
  cancelPollJobs,
  schedulePollJobs,
  scheduleApprovalExpiry,
  cancelApprovalExpiry,
  cancelWaitlistExpiry,
  enqueueWaitlistJoined,
  enqueueWaitlistOffer,
  enqueuePush,
  enqueueResend,
  enqueueTestSend,
  nudgeRelay,
  QueueName,
  syncDigestSchedulers,
} from '@scheduler/jobs';
import type {
  AdminEmailQueueLike,
  DigestSchedulerQueue,
  EmailDomainQueueLike,
  HoldQueueLike,
  PollJobsQueueLike,
  ApprovalJobsQueueLike,
  NotificationsQueueLike,
} from '@scheduler/jobs';
import { toIsoUtc } from '@scheduler/scheduling';
import { buildAvatarUrl } from '@scheduler/shared';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { ApiEnv } from '@scheduler/shared/env';

import type { AppDeps } from './app-deps';
import { createBackgroundTasks } from './lib/background';
import type { BackgroundTasks } from './lib/background';
import { systemClock } from './lib/clock';
import type { Clock } from './lib/clock';
import { isSecureCookieEnv } from './lib/cookies';
import { NotFoundError } from './lib/errors';
import type { Logger } from './lib/logger';
import { createFakeMedia } from './lib/media/fake-media';
import type { MediaPort } from './lib/media/media-port';
import { createS3Media } from './lib/media/s3-media';
import { createPasswordHasher } from './lib/password';
import { createLimiter } from './lib/rate-limit/limiter';
import { bookingPageHostnames, createTurnstileVerifier } from './lib/turnstile';
import type { Csrf } from './middleware/csrf';
import { createCsrf, resolveCsrfSecret } from './middleware/csrf';
import { createRateLimits, enforce } from './middleware/rate-limit';
import type { RateLimits } from './middleware/rate-limit';
import { createAccountDeletionRepository } from './modules/account/account-deletion.repository';
import { createAccountDeletionService } from './modules/account/account-deletion.service';
import type { AccountDeletionService } from './modules/account/account-deletion.service';
import type { AccountService } from './modules/account/account.service';
import { createAccountService } from './modules/account/account.service';
import { createApprovalService } from './modules/approvals/approvals.service';
import type { ApprovalService } from './modules/approvals/approvals.service';
import { createAcceptInviteService } from './modules/auth/accept-invite.service';
import type { AcceptInviteService } from './modules/auth/accept-invite.service';
import { createAuthEmails } from './modules/auth/auth-emails';
import type { UserViews } from './modules/auth/auth.mapper';
import { createUserViews } from './modules/auth/auth.mapper';
import type { AuthLimiters } from './modules/auth/auth.routes';
import { createAuthService } from './modules/auth/auth.service';
import type { AuthService } from './modules/auth/auth.service';
import { createEmailVerificationService } from './modules/auth/email-verification.service';
import type { EmailVerificationService } from './modules/auth/email-verification.service';
import { createGoogleAuthService } from './modules/auth/google/google-auth.service';
import type { GoogleAuthService } from './modules/auth/google/google-auth.service';
import { createOAuthStateStore } from './modules/auth/google/oauth-state.store';
import { createLockout } from './modules/auth/lockout';
import { createPasswordResetService } from './modules/auth/password-reset.service';
import type { PasswordResetService } from './modules/auth/password-reset.service';
import { createTwoFactorStore } from './modules/auth/two-factor/challenge.store';
import { createTwoFactorRepository } from './modules/auth/two-factor/two-factor.repository';
import { createTwoFactorService } from './modules/auth/two-factor/two-factor.service';
import type { TwoFactorService } from './modules/auth/two-factor/two-factor.service';
import { createUserRepository } from './modules/auth/user.repository';
import { createCalendarBusySource } from './modules/availability/busy-source';
import { createBusyRepository } from './modules/availability/busy.repository';
import { createSlotsCache } from './modules/availability/cache';
import { createAvailabilityInvalidator } from './modules/availability/invalidation';
import { createSlotsRepository } from './modules/availability/repository';
import type { AvailabilityService } from './modules/availability/service';
import { createAvailabilityService } from './modules/availability/service';
import type { AvatarService } from './modules/avatar/avatar.service';
import { createAvatarService } from './modules/avatar/avatar.service';
import { createEditLocation } from './modules/bookings/actions/edit-location.service';
import { createMarkNoShow } from './modules/bookings/actions/no-show.service';
import { createRequestReschedule } from './modules/bookings/actions/request-reschedule.service';
import { createResendConfirmation } from './modules/bookings/actions/resend-confirmation.service';
import { createBookingRepository } from './modules/bookings/booking.repository';
import type { BookingService, BookingServiceDeps } from './modules/bookings/booking.service';
import { createBookingService } from './modules/bookings/booking.service';
import { createBotGuard, disabledBotGuard } from './modules/bookings/bot-guard';
import type { BotGuard } from './modules/bookings/bot-guard';
import { createBookingExport } from './modules/bookings/export/export.service';
import type { BookingExport } from './modules/bookings/export/export.service';
import type { IcsService } from './modules/bookings/ics.service';
import { createIcsService } from './modules/bookings/ics.service';
import { createIdempotencyStore } from './modules/bookings/idempotency';
import type { ManageService, ManageServiceDeps } from './modules/bookings/manage.service';
import { createManageService } from './modules/bookings/manage.service';
import type { BookingActions } from './modules/bookings/owner.controller';
import { createOwnerBookingRepository } from './modules/bookings/owner.repository';
import { createOwnerBookingService } from './modules/bookings/owner.service';
import type { OwnerBookingService } from './modules/bookings/owner.service';
import { createSeriesRepository } from './modules/bookings/recurring/series.repository';
import { createReassignService } from './modules/bookings/round-robin/reassign.service';
import type { ReassignService } from './modules/bookings/round-robin/reassign.service';
import { createRoundRobinRepository } from './modules/bookings/round-robin/round-robin.repository';
import type { CspReportService } from './modules/csp-reports/service';
import { createCspReportService } from './modules/csp-reports/service';
import { createUnsubscribeRepository } from './modules/email/unsubscribe.repository';
import { createUnsubscribeService } from './modules/email/unsubscribe.service';
import type { UnsubscribeService } from './modules/email/unsubscribe.service';
import { createMessagesRepository } from './modules/email-admin/messages.repository';
import { createMessagesService } from './modules/email-admin/messages.service';
import type { MessagesService } from './modules/email-admin/messages.service';
import { createStatsRepository } from './modules/email-admin/stats.repository';
import { createStatsService } from './modules/email-admin/stats.service';
import type { StatsService } from './modules/email-admin/stats.service';
import { createSuppressionsRepository } from './modules/email-admin/suppressions.repository';
import { createSuppressionsService } from './modules/email-admin/suppressions.service';
import type { SuppressionsService } from './modules/email-admin/suppressions.service';
import { createTestSendService } from './modules/email-admin/test-send.service';
import type { TestSendService } from './modules/email-admin/test-send.service';
import { createEmailDomainsRepository } from './modules/email-domains/email-domains.repository';
import type { EmailDomainsService } from './modules/email-domains/email-domains.service';
import { createEmailDomainsService } from './modules/email-domains/email-domains.service';
import { createEventSettingsRepository } from './modules/event-types/event-settings.repository';
import { createEventSettingsService } from './modules/event-types/event-settings.service';
import type { EventSettingsService } from './modules/event-types/event-settings.service';
import { createEventTypeRepository } from './modules/event-types/event-types.repository';
import { createEventTypeService } from './modules/event-types/event-types.service';
import type { EventTypeService } from './modules/event-types/event-types.service';
import { createHostsRepository } from './modules/event-types/hosts/hosts.repository';
import { createHostsService } from './modules/event-types/hosts/hosts.service';
import type { HostsService } from './modules/event-types/hosts/hosts.service';
import { createFeedbackRepository } from './modules/feedback/feedback.repository';
import type { FeedbackService } from './modules/feedback/feedback.service';
import { createFeedbackService } from './modules/feedback/feedback.service';
import { createGlobalRuleRepository } from './modules/global-rules/global-rule.repository';
import { createGlobalRuleService } from './modules/global-rules/global-rules.service';
import type { GlobalRuleService } from './modules/global-rules/global-rules.service';
import { createDurableHoldRepository } from './modules/holds/durable.repository';
import { createDurableHoldService } from './modules/holds/durable.service';
import type { DurableHoldService } from './modules/holds/durable.service';
import { createHoldRepository } from './modules/holds/repository';
import { createHoldService } from './modules/holds/service';
import type { HoldService } from './modules/holds/service';
import { createHolidayRepository } from './modules/holidays/holidays.repository';
import { createHolidayService } from './modules/holidays/holidays.service';
import type { HolidayService } from './modules/holidays/holidays.service';
import type { CalendarBackend } from './modules/integrations/calendar-backend';
import { createCalendarBackend } from './modules/integrations/calendar-backend';
import type { CalendarsService } from './modules/integrations/calendars.service';
import { createCalendarsService } from './modules/integrations/calendars.service';
import { createCalendarOAuthStateStore } from './modules/integrations/oauth-state.store';
import type { CalendarSyncQueue, OAuthService } from './modules/integrations/oauth.service';
import { createOAuthService } from './modules/integrations/oauth.service';
import { createIntegrationsRepository } from './modules/integrations/repository';
import { createNotificationPreferencesRepository } from './modules/notification-preferences/notification-preferences.repository';
import { createNotificationPreferencesService } from './modules/notification-preferences/notification-preferences.service';
import type { NotificationPreferencesService } from './modules/notification-preferences/notification-preferences.service';
import { createNotificationTemplateRepository } from './modules/notification-templates/notification-template.repository';
import { createNotificationTemplateService } from './modules/notification-templates/notification-templates.service';
import type { NotificationTemplateService } from './modules/notification-templates/notification-templates.service';
import { createPreviewBookingSource } from './modules/notification-templates/preview-booking';
import { createOwnerCalendarRepository } from './modules/owner-calendar/repository';
import { createOwnerCalendarService } from './modules/owner-calendar/service';
import type { OwnerCalendarService } from './modules/owner-calendar/service';
import { createPollRepository } from './modules/polls/repository';
import { createPollService } from './modules/polls/service';
import type { PollService } from './modules/polls/service';
import { createProfileRepository } from './modules/profile/profile.repository';
import { createProfileService } from './modules/profile/profile.service';
import type { ProfileService } from './modules/profile/profile.service';
import { createPublicRepository } from './modules/public/repository';
import { createPublicService } from './modules/public/service';
import type { PublicService } from './modules/public/service';
import type { PublicProfileService } from './modules/public-profile/public-profile.service';
import { createPublicProfileService } from './modules/public-profile/public-profile.service';
import { createPushSubscriptionRepository } from './modules/push/push.repository';
import type { PushService } from './modules/push/push.service';
import { createPushService } from './modules/push/push.service';
import { createQuestionRepository } from './modules/questions/repository';
import type { QuestionRepository } from './modules/questions/repository';
import { createQuestionService } from './modules/questions/service';
import type { QuestionService } from './modules/questions/service';
import { createRescheduleRequestRepository } from './modules/reschedule-requests/reschedule-requests.repository';
import type { RescheduleRequestService } from './modules/reschedule-requests/reschedule-requests.service';
import { createRescheduleRequestService } from './modules/reschedule-requests/reschedule-requests.service';
import { createPublicRoutingService } from './modules/routing/public-routing.service';
import type { PublicRoutingService } from './modules/routing/public-routing.service';
import { createRoutingRepository } from './modules/routing/routing.repository';
import { createRoutingService } from './modules/routing/routing.service';
import type { RoutingService } from './modules/routing/routing.service';
import { createOverrideRepository } from './modules/schedules/overrides.repository';
import { createOverrideService } from './modules/schedules/overrides.service';
import type { OverrideService } from './modules/schedules/overrides.service';
import { createScheduleRepository } from './modules/schedules/schedules.repository';
import type { ScheduleService } from './modules/schedules/schedules.service';
import { createScheduleService } from './modules/schedules/schedules.service';
import { createSessionCache } from './modules/sessions/session.cache';
import { createSessionRepository } from './modules/sessions/session.repository';
import { createSessionService } from './modules/sessions/session.service';
import type { SessionService } from './modules/sessions/session.service';
import { createOgImageService } from './modules/share/og-image.service';
import { createShareRepository } from './modules/share/share.repository';
import type { ShareService } from './modules/share/share.service';
import { createShareService } from './modules/share/share.service';
import { createShareSnippetRepository } from './modules/share-snippets/repository';
import type { ShareSnippetService } from './modules/share-snippets/service';
import { createShareSnippetService } from './modules/share-snippets/service';
import { snippetKeyringOf } from './modules/share-snippets/signing';
import { createSingleUseLinkRepository } from './modules/single-use-links/repository';
import type { SingleUseLinkService } from './modules/single-use-links/service';
import { createSingleUseLinkService } from './modules/single-use-links/service';
import { createTeamRepository } from './modules/team/team.repository';
import { createTeamService } from './modules/team/team.service';
import type { TeamService } from './modules/team/team.service';
import { createTrackingRepository } from './modules/tracking/tracking.repository';
import { createTrackingService } from './modules/tracking/tracking.service';
import type { TrackingService } from './modules/tracking/tracking.service';
import { createVacationRepository } from './modules/vacations/vacation.repository';
import type { VacationService } from './modules/vacations/vacations.service';
import { createVacationService } from './modules/vacations/vacations.service';
import { createVerificationTokenRepository } from './modules/verification/verification-token.repository';
import { createVerificationService } from './modules/verification/verification.service';
import { createWaitlistRepository } from './modules/waitlist/waitlist.repository';
import { createWaitlistService } from './modules/waitlist/waitlist.service';
import type { WaitlistService } from './modules/waitlist/waitlist.service';
import { createCalendarWebhookRepository } from './webhooks-in/google-calendar/repository';
import type { GoogleCalendarWebhookDeps } from './webhooks-in/google-calendar/routes';

/** Request-independent services shared by middleware and feature routers. */
export interface AppServices {
  sessions: SessionService;
  csrf: Csrf;
  auth: AuthService;
  emailVerification: EmailVerificationService;
  passwordReset: PasswordResetService;
  /** F01: TOTP two-factor sign-in, recovery codes and step-up. */
  twoFactor: TwoFactorService;
  google: GoogleAuthService;
  account: AccountService;
  accountDeletion: AccountDeletionService;
  /** Phase 13 M0: the owner's co-hosts and invites; invite acceptance (signed-out side). */
  team: TeamService;
  acceptInvite: AcceptInviteService;
  profile: ProfileService;
  publicProfile: PublicProfileService;
  schedules: ScheduleService;
  overrides: OverrideService;
  eventTypes: EventTypeService;
  /** Phase 13 M6: waitlists (public join, leave and claim pages; the owner's list). */
  waitlist: WaitlistService;
  eventSettings: EventSettingsService;
  /** Phase 13 M2: who hosts each event (collective events). */
  eventHosts: HostsService;
  availability: AvailabilityService;
  /** Phase 9 M4: owner-wide scheduling rules. */
  globalRules: GlobalRuleService;
  /** Phase 9 M6: public holiday import and vacation periods. */
  holidays: HolidayService;
  vacations: VacationService;
  /** Phase 9 M7: the owner calendar, blocks and quick toggles. */
  ownerCalendar: OwnerCalendarService;
  questions: QuestionService;
  publicPages: PublicService;
  /** Phase 12 M5: QR codes, link-preview images and meta for events and profiles. */
  share: ShareService;
  /** Phase 11 M2. */
  singleUseLinks: SingleUseLinkService;
  holds: HoldService;
  /** Phase 11 M1: tentative holds for polls and shared-availability snippets. */
  durableHolds: DurableHoldService;
  /** Phase 11 M4. */
  polls: PollService;
  /** Phase 11 M6: shared-availability snippets (signed `/q/:token` links). */
  shareSnippets: ShareSnippetService;
  bookings: BookingService;
  ics: IcsService;
  manage: ManageService;
  ownerBookings: OwnerBookingService;
  /** Phase 13 M3: round-robin reassignment (one booking, or all of a removed co-host's). */
  reassign: ReassignService;
  /** Phase 13 M4: routing forms (owner) and their public page. */
  routing: RoutingService;
  publicRouting: PublicRoutingService;
  /** Phase 12 M2: approve / decline requests (owner app, bulk, one-click links). */
  approvals: ApprovalService;
  /** Phase 10 M3: request reschedule, no-show, edit location, resend; CSV export. */
  bookingActions: BookingActions;
  bookingExport: BookingExport;
  /** Phase 10 M3: the built-in feedback page and the "pick a new time" link. */
  feedback: FeedbackService;
  rescheduleRequests: RescheduleRequestService;
  /** Phase 10 M4: the owner's browser push subscriptions. */
  push: PushService;
  /** Phase 10 M5: notification channels and the digest schedule. */
  notificationPreferences: NotificationPreferencesService;
  /** Phase 10 M6: the message log, test send and suppressions. */
  emailAdmin: {
    messages: MessagesService;
    suppressions: SuppressionsService;
    testSend: TestSendService;
    stats: StatsService;
  };
  /** Phase 7: reminder unsubscribe links (RFC 8058). */
  unsubscribe: UnsubscribeService;
  /** Phase 10 M8: the open pixel and click redirects of tracked emails. */
  tracking: TrackingService;
  /** Phase 10 M9: sending domains — records, checks, DKIM rotation, MTA-STS. */
  emailDomains: EmailDomainsService;
  /** Phase 10 M2: the owner's email wording, editor preview and reset. */
  notificationTemplates: NotificationTemplateService;
  questionRepository: QuestionRepository;
  calendarOAuth: OAuthService;
  calendars: CalendarsService;
  calendarBackend: CalendarBackend;
  avatars: AvatarService;
  views: UserViews;
  background: BackgroundTasks;
  limiters: AuthLimiters;
  /** Phase 8 M1: every request limit, bound to one Redis sliding-window limiter. */
  rateLimits: RateLimits;
  /** Phase 8 M0: sampled, sanitized CSP violation logging. */
  cspReports: CspReportService;
  /** Phase 8 M2: booking-form bot protection (challenge on the event page, check on create). */
  botGuard: BotGuard;
  /** Phase 9 M1: Google push notifications (mounted in app.ts, outside /api/v1's middleware). */
  calendarWebhook: GoogleCalendarWebhookDeps;
}

/**
 * The S3-compatible bucket when configured (production requires it: env schema); otherwise
 * in-memory storage, so development and tests run without one (uploads are lost on restart).
 */
export function selectMedia(env: ApiEnv, logger: Logger): MediaPort {
  const { STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY } =
    env;
  if (STORAGE_ENDPOINT && STORAGE_BUCKET && STORAGE_ACCESS_KEY_ID && STORAGE_SECRET_ACCESS_KEY) {
    return createS3Media({
      endpoint: STORAGE_ENDPOINT,
      region: env.STORAGE_REGION,
      bucket: STORAGE_BUCKET,
      accessKeyId: STORAGE_ACCESS_KEY_ID,
      secretAccessKey: STORAGE_SECRET_ACCESS_KEY,
    });
  }
  if (env.NODE_ENV === 'development') {
    logger.warn('File storage is not configured: avatars are kept in memory until restart');
  }
  return createFakeMedia();
}

/** The outbox relay's queue (Phase 6 M5): nudged after each booking commit. A stub if absent. */
function domainEventsQueueFrom(deps: AppDeps): Parameters<typeof nudgeRelay>[0] {
  const queue = deps.queues.find((q) => q.name === QueueName.DOMAIN_EVENTS);
  if (queue !== undefined) return queue as unknown as Parameters<typeof nudgeRelay>[0];
  return { name: QueueName.DOMAIN_EVENTS, add: () => Promise.resolve(undefined) };
}

/** Jobs for the worker's calendar-sync processor; a stub queue when none was given (unit tests). */
function calendarSyncQueueFrom(deps: AppDeps): CalendarSyncQueue {
  const queue =
    deps.calendarSyncQueue ?? deps.queues.find((q) => q.name === QueueName.CALENDAR_SYNC);
  if (queue !== undefined) return queue as CalendarSyncQueue;
  return { name: QueueName.CALENDAR_SYNC, add: () => Promise.resolve(undefined) };
}

/** Phase 10 M4: push jobs go to the worker; a stub queue when none was given (unit tests). */
function notificationsQueueFrom(deps: AppDeps): NotificationsQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.NOTIFICATIONS);
  if (queue !== undefined) return queue as unknown as NotificationsQueueLike;
  return { name: QueueName.NOTIFICATIONS, add: () => Promise.resolve(undefined) };
}

/** Phase 10 M6: resend / test-send jobs go to the worker's email queue; a stub without one. */
function adminEmailQueueFrom(deps: AppDeps): AdminEmailQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.EMAIL);
  if (queue !== undefined) return queue as unknown as AdminEmailQueueLike;
  return { name: QueueName.EMAIL, add: () => Promise.resolve(undefined) };
}

/** Phase 10 M9: domain re-checks go to the mailer's queue; a stub without one. */
function emailDomainQueueFrom(deps: AppDeps): EmailDomainQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.EMAIL_DOMAIN);
  if (queue !== undefined) return queue as unknown as EmailDomainQueueLike;
  return { name: QueueName.EMAIL_DOMAIN, add: () => Promise.resolve(undefined) };
}

/** Phase 11 M5: poll reminder/close jobs (add and remove) on the maintenance queue; a stub without. */
function pollJobsQueueFrom(deps: AppDeps): PollJobsQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.MAINTENANCE);
  if (queue !== undefined) return queue as unknown as PollJobsQueueLike;
  return {
    name: QueueName.MAINTENANCE,
    add: () => Promise.resolve(undefined),
    remove: () => Promise.resolve(0),
  };
}

/** Phase 12 M2: request-expiry jobs go to the maintenance queue; a stub without one. */
function approvalJobsQueueFrom(deps: AppDeps): ApprovalJobsQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.MAINTENANCE);
  if (queue !== undefined) return queue as unknown as ApprovalJobsQueueLike;
  return {
    name: QueueName.MAINTENANCE,
    add: () => Promise.resolve(undefined),
    remove: () => Promise.resolve(0),
  };
}

/** Phase 11 M1: hold-expiry jobs go to the maintenance queue; a stub without one. */
function holdQueueFrom(deps: AppDeps): HoldQueueLike {
  const queue = deps.queues.find((q) => q.name === QueueName.MAINTENANCE);
  if (queue !== undefined) return queue as unknown as HoldQueueLike;
  return { name: QueueName.MAINTENANCE, add: () => Promise.resolve(undefined) };
}

/** Phase 10 M5: digest schedulers live on the maintenance queue; a no-op stub without one. */
function maintenanceQueueFrom(deps: AppDeps): DigestSchedulerQueue {
  const queue = deps.queues.find((q) => q.name === QueueName.MAINTENANCE);
  if (queue !== undefined) return queue;
  return {
    upsertJobScheduler: () => Promise.resolve(undefined as never),
    removeJobScheduler: () => Promise.resolve(false),
  };
}

/** Google sign-in is off unless both credentials are set (env schema enforces the pair). */
function googleIdentityFrom(deps: AppDeps): GoogleIdentityClient | undefined {
  if (deps.googleIdentity !== undefined) return deps.googleIdentity;
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = deps.env;
  if (GOOGLE_CLIENT_ID === undefined || GOOGLE_CLIENT_SECRET === undefined) return undefined;
  if (GOOGLE_REDIRECT_URI === undefined) return undefined;
  return createGoogleIdentityClient({
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
  });
}

/**
 * Phase 8 M2. Off unless BOT_PROTECTION_ENABLED (on by default in production); without
 * Turnstile keys (development only: the env schema requires them in production) the guard
 * still runs the honeypot and timing checks.
 */
function botGuardFrom(env: ApiEnv, logger: Logger, clock: Clock): BotGuard {
  if (!env.BOT_PROTECTION_ENABLED) return disabledBotGuard;
  const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secret } = env;
  return createBotGuard({
    secret: env.SIGNING_SECRET,
    turnstile:
      siteKey === undefined || secret === undefined
        ? null
        : {
            siteKey,
            verify: createTurnstileVerifier({
              secret,
              allowedHostnames: bookingPageHostnames(env),
            }),
          },
    clock,
    logger,
  });
}

export function buildServices(deps: AppDeps): AppServices {
  const { env, logger, prisma, redis } = deps;
  const background = deps.background ?? createBackgroundTasks(logger);
  const users = createUserRepository(prisma);
  const sessions = createSessionService({
    repository: createSessionRepository(prisma),
    cache: createSessionCache(redis),
    env,
    logger,
    adminEmails: env.ADMIN_EMAILS,
  });
  const hasher = createPasswordHasher({ memoryKib: env.ARGON2_MEMORY_KIB });
  const lockout = createLockout(redis);
  // Wall-clock time even when tests freeze `deps.clock`: limits are about real request rates.
  const rateLimits = createRateLimits(createLimiter(redis, systemClock.now), {
    slotsPerMinute: env.PUBLIC_SLOTS_RATE_LIMIT_PER_MIN,
  });
  const verification = createVerificationService(createVerificationTokenRepository(prisma));
  const emails = createAuthEmails({
    verification,
    emailQueue: deps.emailQueue,
    webUrl: env.WEB_PUBLIC_URL,
  });

  // Every availability write bumps the owner's slots-cache version.
  const onAvailabilityChange = createAvailabilityInvalidator(redis, logger);
  const schedules = createScheduleService({
    schedules: createScheduleRepository(prisma, logger),
    logger,
    onAvailabilityChange,
  });

  const clock = deps.clock ?? systemClock;
  const teamRepository = createTeamRepository(prisma);
  const acceptInvite = createAcceptInviteService({
    team: teamRepository,
    sessions,
    hasher,
    onCoHostCreated: (user) => schedules.ensureDefault(user.id, user.timeZone),
    clock,
    logger,
  });

  const cipher =
    deps.tokenCipher ??
    createTokenCipher(parseKeyring(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID));
  const twoFactor = createTwoFactorService({
    repository: createTwoFactorRepository(prisma),
    store: createTwoFactorStore(redis),
    cipher,
    hasher,
    users,
    sessions,
    lockout,
    emails,
    clock,
    logger,
  });

  const google = createGoogleAuthService({
    google: googleIdentityFrom(deps),
    states: createOAuthStateStore(redis),
    users,
    sessions,
    logger,
    signupOpen: env.SIGNUP_MODE === 'open',
    onOwnerCreated: (user) => schedules.ensureDefault(user.id, user.timeZone),
    acceptInvite,
    completeSignIn: twoFactor.completeSignIn,
  });

  const botGuard = botGuardFrom(env, logger, clock);
  const integrations = createIntegrationsRepository(prisma, clock);
  const calendarBackend = createCalendarBackend({
    env,
    redis,
    clock,
    cipher,
    tokenStore: integrations.tokenStore,
    provider: deps.calendarProvider,
    oauth: deps.calendarOAuth,
  });
  const syncQueue = calendarSyncQueueFrom(deps);
  const calendarOAuth = createOAuthService({
    oauth: calendarBackend.oauth,
    states: createCalendarOAuthStateStore(redis),
    repository: integrations,
    cipher,
    syncQueue,
    redis,
    clock,
    logger,
  });

  const questionRepository = createQuestionRepository(prisma);

  const profiles = createProfileRepository(prisma);
  const maintenanceQueue = maintenanceQueueFrom(deps);
  const notificationPreferences = createNotificationPreferencesService({
    repository: createNotificationPreferencesRepository(prisma),
    syncDigests: (userId, input) => syncDigestSchedulers(maintenanceQueue, userId, input),
    logger,
    trackingAvailable: env.EMAIL_TRACKING_ENABLED,
  });
  const media = deps.media ?? selectMedia(env, logger);
  const avatars = createAvatarService({
    media,
    users,
    profiles,
    prefix: env.STORAGE_AVATAR_PREFIX,
    logger,
  });
  const views = createUserViews(
    (avatarId) => buildAvatarUrl(env.API_PUBLIC_URL, avatarId),
    env.ADMIN_EMAILS,
  );

  const holdRepository = createHoldRepository(redis);
  const domainEventsQueue = domainEventsQueueFrom(deps);

  const bookingRepository = createBookingRepository(prisma, logger);
  const availability = createAvailabilityService({
    repository: createSlotsRepository(prisma),
    busy: createCalendarBusySource({
      repository: createBusyRepository(prisma),
      provider: calendarBackend.provider,
      tokens: calendarBackend.tokens,
      redis,
      syncQueue,
      clock,
      logger,
      staleAfterMin: env.BUSY_STALE_AFTER_MIN,
    }),
    logger,
    clock,
    assertInput: env.NODE_ENV !== 'production',
    globalRulesEnabled: env.GLOBAL_RULES_ENABLED,
    cache: createSlotsCache(redis, env.SLOTS_CACHE_TTL_SEC, logger),
    // Other sessions' live holds, hidden from a viewer's slots (never cached).
    heldBy: async (ownerId, viewer) =>
      (await holdRepository.active(ownerId, clock.now()))
        .filter((hold) => hold.sessionId !== viewer)
        .map(({ start, end }) => ({ start, end })),
  });

  const vacations = createVacationService({
    vacations: createVacationRepository(prisma, logger),
    clock,
    onAvailabilityChange,
  });
  const publicPages = createPublicService({
    profiles,
    events: createPublicRepository(prisma),
    questions: questionRepository,
    views,
    vacationOf: (ownerId, timeZone) => vacations.publicFor(ownerId, timeZone),
  });
  const singleUseLinks = createSingleUseLinkService({
    repository: createSingleUseLinkRepository(prisma, logger),
    availability,
    publicPages,
    cipher,
    clock,
    webUrl: env.WEB_PUBLIC_URL,
    meetReady: (ownerId) => integrations.meetReady(ownerId),
  });

  const durableHolds = createDurableHoldService({
    holds: createDurableHoldRepository(prisma, logger),
    clock,
    onAvailabilityChange,
    scheduleExpiry: ({ holdId, ownerId, expiresAt }) =>
      enqueueHoldExpire(holdQueueFrom(deps), { holdId, ownerId }, { expiresAt, now: clock.now() }),
    logger,
  });
  const pollEmailQueue = { name: QueueName.EMAIL, add: deps.emailQueue.add.bind(deps.emailQueue) };
  const pollJobsQueue = pollJobsQueueFrom(deps);
  const polls = createPollService({
    // The booking service is built below; finalize only runs once everything exists.
    bookings: {
      createInternal: (command) => bookingService.createInternal(command),
    },
    jobs: {
      schedule: (pollId, deadline) =>
        schedulePollJobs(pollJobsQueue, { pollId, deadline }, clock.now()).catch(
          (error: unknown) => {
            logger.warn({ err: error, pollId }, 'Could not schedule poll jobs');
          },
        ),
      cancel: (pollId) =>
        cancelPollJobs(pollJobsQueue, pollId).catch((error: unknown) => {
          logger.warn({ err: error, pollId }, 'Could not remove poll jobs');
        }),
    },
    polls: createPollRepository(prisma, logger),
    availability,
    holds: durableHolds,
    cipher,
    clock,
    webUrl: env.WEB_PUBLIC_URL,
    botGuard,
    sendEmail: ({ kind, to, name, poll, link, startUtc, endUtc }) =>
      enqueuePollEmail(pollEmailQueue, {
        kind,
        to,
        data: {
          name,
          pollTitle: poll.title,
          hostName: poll.ownerName,
          deadline: toIsoUtc(poll.deadline),
          timeZone: poll.timeZone,
          ...(link === undefined ? {} : { link }),
          ...(startUtc === undefined ? {} : { startUtc: toIsoUtc(startUtc) }),
          ...(endUtc === undefined ? {} : { endUtc: toIsoUtc(endUtc) }),
        },
      }).catch((error: unknown) => {
        logger.warn({ err: error, pollId: poll.id, kind }, 'Could not queue a poll email');
      }),
    // At most one push per poll per 10 minutes (Redis SET NX as the gate).
    notifyVote: async (poll, voterName) => {
      const fresh = await redis.set(`poll-push:${poll.id}`, '1', 'EX', 600, 'NX');
      if (fresh === null) return;
      await enqueuePush(notificationsQueueFrom(deps), {
        userId: poll.ownerId,
        kind: 'alert',
        alert: {
          key: `poll-vote:${poll.id}`,
          title: `New vote on “${poll.title}”`,
          body: `${voterName} answered your poll.`,
        },
      });
    },
  });

  const shareSnippets = createShareSnippetService({
    repository: createShareSnippetRepository(prisma, logger),
    availability,
    holds: durableHolds,
    publicPages,
    keyring: snippetKeyringOf({
      secret: env.SNIPPET_SIGNING_SECRET,
      version: env.SNIPPET_SIGNING_KEY_VERSION,
      previous: env.SNIPPET_SIGNING_SECRET_PREVIOUS,
    }),
    clock,
    webUrl: env.WEB_PUBLIC_URL,
  });

  const approvalJobsQueue = approvalJobsQueueFrom(deps);
  const seriesRepository = createSeriesRepository(prisma);
  // Phase 13 M6: waitlist jobs share the maintenance queue with the approval expiries.
  const waitlistQueue = approvalJobsQueue;
  const lostJob = (what: string) => (error: unknown) => {
    logger.warn({ err: error }, `Could not queue a waitlist ${what}`);
  };
  const waitlist = createWaitlistService({
    repository: createWaitlistRepository(prisma, logger),
    availability,
    botGuard,
    cipher,
    jobs: {
      // A lost "joined" email is only a lost receipt; a lost offer is caught by the next freed
      // time or the owner's "offer now"; a lost expiry by the 5-minute sweep.
      joined: (entryId, leave) =>
        enqueueWaitlistJoined(waitlistQueue, { entryId, leave }).catch(lostJob('email')),
      offer: (offer) =>
        enqueueWaitlistOffer(waitlistQueue, offer, clock.now()).catch(lostJob('offer')),
      cancelExpiry: (entryId) =>
        cancelWaitlistExpiry(waitlistQueue, entryId).catch(lostJob('expiry')),
    },
    onAvailabilityChange,
    clock,
    logger,
  });
  const bookingDeps: BookingServiceDeps & ManageServiceDeps = {
    bookings: bookingRepository,
    series: seriesRepository,
    waitlist,
    availability,
    singleUseLinks,
    shareSnippets,
    questions: questionRepository,
    releaseHold: async (holdId, sessionId) => {
      await holdRepository.release(holdId, sessionId);
    },
    idempotency: createIdempotencyStore(redis),
    onAvailabilityChange,
    // A failed nudge only delays side effects until the scheduled relay (every 2 s).
    afterCommit: async () => {
      await nudgeRelay(domainEventsQueue).catch((error: unknown) => {
        logger.warn({ err: error }, 'Could not nudge the outbox relay');
      });
    },
    cipher,
    clock,
    links: { webUrl: env.WEB_PUBLIC_URL, apiUrl: env.API_PUBLIC_URL },
    botGuard,
    eventLimit: (username, slug) =>
      enforce(rateLimits.publicBookingCreateEvent, `${username}/${slug}`.toLowerCase()),
    // A lost job only delays the expiry until the worker's 10-minute sweep.
    approvalJobs: {
      schedule: (target, expiresAt) =>
        scheduleApprovalExpiry(approvalJobsQueue, target, expiresAt, clock.now()).catch(
          (error: unknown) => {
            logger.warn({ err: error, ...target }, 'Could not schedule a request expiry');
          },
        ),
      cancel: (target) =>
        cancelApprovalExpiry(approvalJobsQueue, target).catch((error: unknown) => {
          logger.warn({ err: error, ...target }, 'Could not remove a request expiry');
        }),
    },
  };

  const bookingService = createBookingService(bookingDeps);
  const manage = createManageService(bookingDeps);
  const ownerBookingRepository = createOwnerBookingRepository(prisma);
  const actionDeps = {
    bookings: bookingRepository,
    owned: async (hostId: string, uid: string) => {
      const row = await ownerBookingRepository.findByUid(hostId, uid);
      if (row === null) throw new NotFoundError('Booking not found');
      return row;
    },
    clock,
    cipher,
    links: bookingDeps.links,
    onAvailabilityChange,
    afterCommit: bookingDeps.afterCommit,
  };
  const bookingActions: BookingActions = {
    requestReschedule: createRequestReschedule(actionDeps),
    markNoShow: createMarkNoShow(actionDeps),
    editLocation: createEditLocation({
      ...actionDeps,
      meetReady: (ownerId) => integrations.meetReady(ownerId),
    }),
    resendConfirmation: createResendConfirmation({
      ...actionDeps,
      enqueueEmail: (payload) =>
        enqueueBookingEmail(deps.emailQueue as Parameters<typeof enqueueBookingEmail>[0], payload),
      limit: (bookingId) => enforce(rateLimits.ownerResendBooking, bookingId),
      hostEmail: (hostId) => ownerBookingRepository.ownerEmail(hostId),
    }),
  };
  const holidayProvider = createDateHolidaysProvider();

  return {
    sessions,
    google,
    schedules,
    overrides: createOverrideService({
      overrides: createOverrideRepository(prisma, logger),
      onAvailabilityChange,
    }),
    eventTypes: createEventTypeService(
      createEventTypeRepository(prisma, logger),
      onAvailabilityChange,
      (ownerId) => integrations.meetReady(ownerId),
      (ownerId, eventTypeId) => waitlist.endForEvent(ownerId, eventTypeId),
    ),
    waitlist,
    eventSettings: createEventSettingsService({
      settings: createEventSettingsRepository(prisma, logger),
      onAvailabilityChange,
    }),
    availability,
    globalRules: createGlobalRuleService({
      rules: createGlobalRuleRepository(prisma, logger),
      preview: (ownerId, rule) => availability.previewRule(ownerId, rule),
      onAvailabilityChange,
    }),
    holidays: createHolidayService({
      holidays: createHolidayRepository(prisma, logger),
      provider: holidayProvider,
      clock,
      onAvailabilityChange,
    }),
    vacations,
    ownerCalendar: createOwnerCalendarService({
      calendar: createOwnerCalendarRepository(prisma, logger),
      provider: calendarBackend.provider,
      tokens: calendarBackend.tokens,
      holidays: holidayProvider,
      clock,
      onAvailabilityChange,
    }),
    durableHolds,
    polls,
    shareSnippets,
    holds: createHoldService({
      holds: holdRepository,
      availability,
      clock,
      ttlSec: env.SLOT_HOLD_TTL_SEC,
      maxPerHost: env.SLOT_HOLD_MAX_PER_HOST,
    }),
    ics: createIcsService({
      bookings: bookingRepository,
      series: seriesRepository,
      clock,
      settings: {
        organizerEmail: env.BOOKING_ORGANIZER_EMAIL,
        apiUrl: env.API_PUBLIC_URL,
        webUrl: env.WEB_PUBLIC_URL,
      },
    }),
    bookings: bookingService,
    manage,
    bookingActions,
    bookingExport: createBookingExport({ repository: ownerBookingRepository, clock }),
    feedback: createFeedbackService({
      repository: createFeedbackRepository(prisma, logger),
      clock,
    }),
    push: createPushService({
      repository: createPushSubscriptionRepository(prisma),
      publicKey: env.VAPID_PUBLIC_KEY,
      enqueueTest: (userId) => enqueuePush(notificationsQueueFrom(deps), { userId, kind: 'test' }),
      testLimit: (userId) => enforce(rateLimits.ownerPushTestUser, userId),
    }),
    rescheduleRequests: createRescheduleRequestService({
      repository: createRescheduleRequestRepository(prisma),
      clock,
    }),
    approvals: createApprovalService({
      bookings: bookingRepository,
      owned: actionDeps.owned,
      cipher,
      clock,
      onAvailabilityChange,
      afterCommit: bookingDeps.afterCommit,
      approvalJobs: bookingDeps.approvalJobs,
    }),
    ...(() => {
      const repository = createRoutingRepository(prisma);
      return {
        routing: createRoutingService({
          repository,
          questions: questionRepository,
          webUrl: env.WEB_PUBLIC_URL,
          logger,
        }),
        publicRouting: createPublicRoutingService({
          repository,
          questions: questionRepository,
          botGuard,
          webUrl: env.WEB_PUBLIC_URL,
          logger,
        }),
      };
    })(),
    reassign: createReassignService({
      bookings: bookingRepository,
      owner: ownerBookingRepository,
      roundRobin: createRoundRobinRepository(prisma),
      availability,
      onAvailabilityChange,
      ...(bookingDeps.afterCommit === undefined ? {} : { afterCommit: bookingDeps.afterCommit }),
      clock,
      logger,
    }),
    ownerBookings: createOwnerBookingService({
      repository: ownerBookingRepository,
      manage,
      series: seriesRepository,
      clock,
      ...(bookingDeps.afterCommit === undefined ? {} : { afterCommit: bookingDeps.afterCommit }),
    }),
    notificationTemplates: (() => {
      const repository = createNotificationTemplateRepository(prisma, logger);
      return createNotificationTemplateService({
        templates: repository,
        bookings: createPreviewBookingSource(repository, env.WEB_PUBLIC_URL),
        clock,
      });
    })(),
    unsubscribe: createUnsubscribeService({
      repository: createUnsubscribeRepository(prisma),
      secret: env.EMAIL_UNSUBSCRIBE_SECRET,
    }),
    emailDomains: createEmailDomainsService({
      repository: createEmailDomainsRepository(prisma),
      cipher,
      enqueueCheck: (domainId) => enqueueDomainCheck(emailDomainQueueFrom(deps), domainId),
      identity: { mailerIp: env.MAILER_PUBLIC_IP, heloHostname: env.MAILER_HELO_HOSTNAME },
      generateKeyPair: generateRsaDkimKeyPair,
      // Phase 10 M10: the mailer's warm-up counters, read for the Email domain page.
      warmupCounts: async (keys) =>
        keys.length === 0 ? [] : (await redis.mget(...keys)).map((value) => Number(value ?? 0)),
      clock,
    }),
    tracking: createTrackingService({
      repository: createTrackingRepository(prisma),
      keys:
        env.EMAIL_TRACKING_SECRET === undefined
          ? null
          : {
              active: env.EMAIL_TRACKING_SECRET,
              previous: env.EMAIL_TRACKING_SECRET_PREVIOUS,
            },
      clock,
    }),
    questions: createQuestionService(questionRepository),
    publicPages,
    share: createShareService({
      repository: createShareRepository(prisma),
      og: createOgImageService({ media }),
      webUrl: env.WEB_PUBLIC_URL,
      apiUrl: env.API_PUBLIC_URL,
    }),
    singleUseLinks,
    questionRepository,
    calendarOAuth,
    calendarBackend,
    calendars: createCalendarsService({
      repository: integrations,
      syncQueue,
      redis,
      clock,
      available: calendarOAuth.available,
    }),
    account: createAccountService({
      users,
      sessions,
      verification,
      hasher,
      lockout,
      emails,
      logger,
    }),
    accountDeletion: createAccountDeletionService({
      repository: createAccountDeletionRepository(prisma),
      users,
      sessions,
      integrations,
      calendarOAuth,
      avatars,
      team: teamRepository,
      clock,
      logger,
    }),
    team: createTeamService({
      repository: teamRepository,
      users,
      sessions,
      sendInvite: (invite) => emails.sendCoHostInvite(invite),
      disconnectCalendars: async (userId) => {
        for (const connection of await integrations.listConnections(userId)) {
          await calendarOAuth.disconnect(userId, connection.id);
        }
      },
      avatarUrl: (avatarId) => buildAvatarUrl(env.API_PUBLIC_URL, avatarId),
      clock,
      logger,
    }),
    acceptInvite,
    eventHosts: createHostsService({
      repository: createHostsRepository(prisma),
      avatarUrl: (avatarId) => buildAvatarUrl(env.API_PUBLIC_URL, avatarId),
      onAvailabilityChange,
      logger,
      clock,
    }),
    profile: createProfileService({
      profiles,
      logger,
      onAvailabilityChange,
      onTimeZoneChange: (userId) => notificationPreferences.resyncDigests(userId),
    }),
    notificationPreferences,
    emailAdmin: {
      messages: createMessagesService({
        repository: createMessagesRepository(prisma),
        enqueueResend: (payload) => enqueueResend(adminEmailQueueFrom(deps), payload),
      }),
      stats: createStatsService({ repository: createStatsRepository(prisma) }),
      suppressions: createSuppressionsService({
        repository: createSuppressionsRepository(prisma),
        logger,
      }),
      testSend: createTestSendService({
        ownerEmail: async (userId) => {
          const user = await users.findById(userId);
          if (user === null) throw new NotFoundError('User not found');
          return user.email;
        },
        enqueueTestSend: (payload) => enqueueTestSend(adminEmailQueueFrom(deps), payload),
        limit: (userId) => enforce(rateLimits.ownerEmailTestSendUser, userId),
      }),
    },
    publicProfile: createPublicProfileService(profiles, views),
    views,
    avatars,
    background,
    csrf: createCsrf({ secret: resolveCsrfSecret(env), secureCookie: isSecureCookieEnv(env) }),
    auth: createAuthService({
      users,
      sessions,
      hasher,
      lockout,
      logger,
      googleEnabled: google.enabled,
      signupOpen: env.SIGNUP_MODE === 'open',
      completeSignIn: twoFactor.completeSignIn,
      // Signup succeeds even if the email cannot be queued right now: the owner can resend.
      onOwnerCreated: async (user) => {
        await schedules.ensureDefault(user.id, user.timeZone);
        try {
          await emails.sendVerification(user);
        } catch (error) {
          logger.error({ err: error, userId: user.id }, 'Could not queue the verification email');
        }
      },
    }),
    emailVerification: createEmailVerificationService({ users, verification, emails, logger }),
    passwordReset: createPasswordResetService({
      users,
      verification,
      sessions,
      hasher,
      lockout,
      emails,
      logger,
      completeSignIn: twoFactor.completeSignIn,
    }),
    twoFactor,
    limiters: {
      signupIp: rateLimits.authSignupIp,
      signupChallengeIp: rateLimits.authSignupChallengeIp,
      loginIp: rateLimits.authLoginIp,
      verifyResendUser: rateLimits.authEmailSendUser,
      forgotEmail: rateLimits.authEmailSendEmail,
      forgotIp: rateLimits.authEmailSendIp,
      tokenIp: rateLimits.authTokenUseIp,
    },
    rateLimits,
    botGuard,
    calendarWebhook: {
      repository: createCalendarWebhookRepository(prisma, clock.now),
      queue: syncQueue,
      limiter: rateLimits.webhooksIn,
      logger,
    },
    cspReports: createCspReportService({ logger, sampleRate: env.CSP_REPORT_SAMPLE_RATE }),
  };
}
