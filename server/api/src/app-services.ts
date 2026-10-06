import { createDateHolidaysProvider, createGoogleIdentityClient } from '@scheduler/integrations';
import type { GoogleIdentityClient } from '@scheduler/integrations';
import { nudgeRelay, QueueName } from '@scheduler/jobs';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import type { ApiEnv } from '@scheduler/shared/env';

import type { AppDeps } from './app-deps';
import { createBackgroundTasks } from './lib/background';
import type { BackgroundTasks } from './lib/background';
import { systemClock } from './lib/clock';
import type { Clock } from './lib/clock';
import { isSecureCookieEnv } from './lib/cookies';
import type { Logger } from './lib/logger';
import { createCloudinaryMedia } from './lib/media/cloudinary-media';
import { createFakeMedia } from './lib/media/fake-media';
import type { MediaPort } from './lib/media/media-port';
import { createPasswordHasher } from './lib/password';
import { createLimiter } from './lib/rate-limit/limiter';
import { createTurnstileVerifier } from './lib/turnstile';
import type { Csrf } from './middleware/csrf';
import { createCsrf, resolveCsrfSecret } from './middleware/csrf';
import { createRateLimits, enforce } from './middleware/rate-limit';
import type { RateLimits } from './middleware/rate-limit';
import type { AccountService } from './modules/account/account.service';
import { createAccountService } from './modules/account/account.service';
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
import { createBookingRepository } from './modules/bookings/booking.repository';
import { createBookingService } from './modules/bookings/booking.service';
import type { BookingService, BookingServiceDeps } from './modules/bookings/booking.service';
import type { BotGuard } from './modules/bookings/bot-guard';
import { createBotGuard, disabledBotGuard } from './modules/bookings/bot-guard';
import { createIcsService } from './modules/bookings/ics.service';
import type { IcsService } from './modules/bookings/ics.service';
import { createIdempotencyStore } from './modules/bookings/idempotency';
import { createManageService } from './modules/bookings/manage.service';
import type { ManageService, ManageServiceDeps } from './modules/bookings/manage.service';
import { createOwnerBookingRepository } from './modules/bookings/owner.repository';
import { createOwnerBookingService } from './modules/bookings/owner.service';
import type { OwnerBookingService } from './modules/bookings/owner.service';
import type { CspReportService } from './modules/csp-reports/service';
import { createCspReportService } from './modules/csp-reports/service';
import { createUnsubscribeRepository } from './modules/email/unsubscribe.repository';
import { createUnsubscribeService } from './modules/email/unsubscribe.service';
import type { UnsubscribeService } from './modules/email/unsubscribe.service';
import { createEventSettingsRepository } from './modules/event-types/event-settings.repository';
import { createEventSettingsService } from './modules/event-types/event-settings.service';
import type { EventSettingsService } from './modules/event-types/event-settings.service';
import { createEventTypeRepository } from './modules/event-types/event-types.repository';
import { createEventTypeService } from './modules/event-types/event-types.service';
import type { EventTypeService } from './modules/event-types/event-types.service';
import { createGlobalRuleRepository } from './modules/global-rules/global-rule.repository';
import { createGlobalRuleService } from './modules/global-rules/global-rules.service';
import type { GlobalRuleService } from './modules/global-rules/global-rules.service';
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
import { createOwnerCalendarRepository } from './modules/owner-calendar/repository';
import { createOwnerCalendarService } from './modules/owner-calendar/service';
import type { OwnerCalendarService } from './modules/owner-calendar/service';
import { createProfileRepository } from './modules/profile/profile.repository';
import { createProfileService } from './modules/profile/profile.service';
import type { ProfileService } from './modules/profile/profile.service';
import { createPublicRepository } from './modules/public/repository';
import { createPublicService } from './modules/public/service';
import type { PublicService } from './modules/public/service';
import type { PublicProfileService } from './modules/public-profile/public-profile.service';
import { createPublicProfileService } from './modules/public-profile/public-profile.service';
import { createQuestionRepository } from './modules/questions/repository';
import type { QuestionRepository } from './modules/questions/repository';
import { createQuestionService } from './modules/questions/service';
import type { QuestionService } from './modules/questions/service';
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
import { createVacationRepository } from './modules/vacations/vacation.repository';
import type { VacationService } from './modules/vacations/vacations.service';
import { createVacationService } from './modules/vacations/vacations.service';
import { createVerificationTokenRepository } from './modules/verification/verification-token.repository';
import { createVerificationService } from './modules/verification/verification.service';
import { createCalendarWebhookRepository } from './webhooks-in/google-calendar/repository';
import type { GoogleCalendarWebhookDeps } from './webhooks-in/google-calendar/routes';

/** Request-independent services shared by middleware and feature routers. */
export interface AppServices {
  sessions: SessionService;
  csrf: Csrf;
  auth: AuthService;
  emailVerification: EmailVerificationService;
  passwordReset: PasswordResetService;
  google: GoogleAuthService;
  account: AccountService;
  profile: ProfileService;
  publicProfile: PublicProfileService;
  schedules: ScheduleService;
  overrides: OverrideService;
  eventTypes: EventTypeService;
  eventSettings: EventSettingsService;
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
  holds: HoldService;
  bookings: BookingService;
  ics: IcsService;
  manage: ManageService;
  ownerBookings: OwnerBookingService;
  /** Phase 7: reminder unsubscribe links (RFC 8058). */
  unsubscribe: UnsubscribeService;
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
 * Cloudinary when configured (production requires it: env schema); otherwise an in-memory
 * FakeMedia, so development and tests run without an account (avatar uploads cannot complete).
 */
export function selectMedia(env: ApiEnv, logger: Logger): MediaPort {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = env;
  if (CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET) {
    return createCloudinaryMedia({
      cloudName: CLOUDINARY_CLOUD_NAME,
      apiKey: CLOUDINARY_API_KEY,
      apiSecret: CLOUDINARY_API_SECRET,
    });
  }
  if (env.NODE_ENV === 'development') {
    logger.warn('Cloudinary is not configured: using FakeMedia, avatar uploads will not work');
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

/** Hostnames a booking page is served from: Turnstile tokens solved elsewhere are refused. */
const webHostnames = (env: ApiEnv) => [
  ...new Set([env.WEB_PUBLIC_URL, ...env.CORS_ORIGINS].map((url) => new URL(url).hostname)),
];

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
            verify: createTurnstileVerifier({ secret, allowedHostnames: webHostnames(env) }),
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

  const google = createGoogleAuthService({
    google: googleIdentityFrom(deps),
    states: createOAuthStateStore(redis),
    users,
    sessions,
    logger,
    onOwnerCreated: (user) => schedules.ensureDefault(user.id, user.timeZone),
  });

  const clock = deps.clock ?? systemClock;
  const botGuard = botGuardFrom(env, logger, clock);
  const cipher =
    deps.tokenCipher ??
    createTokenCipher(parseKeyring(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID));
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
  const media = deps.media ?? selectMedia(env, logger);
  const views = createUserViews((publicId, version) => media.deliveryUrl(publicId, version));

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

  const bookingDeps: BookingServiceDeps & ManageServiceDeps = {
    bookings: bookingRepository,
    availability,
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
  };

  const manage = createManageService(bookingDeps);
  const holidayProvider = createDateHolidaysProvider();
  const vacations = createVacationService({
    vacations: createVacationRepository(prisma, logger),
    clock,
    onAvailabilityChange,
  });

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
    ),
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
    holds: createHoldService({
      holds: holdRepository,
      availability,
      clock,
      ttlSec: env.SLOT_HOLD_TTL_SEC,
      maxPerHost: env.SLOT_HOLD_MAX_PER_HOST,
    }),
    ics: createIcsService({
      bookings: bookingRepository,
      clock,
      settings: {
        organizerEmail: env.BOOKING_ORGANIZER_EMAIL,
        apiUrl: env.API_PUBLIC_URL,
        webUrl: env.WEB_PUBLIC_URL,
      },
    }),
    bookings: createBookingService(bookingDeps),
    manage,
    ownerBookings: createOwnerBookingService({
      repository: createOwnerBookingRepository(prisma),
      manage,
      clock,
      ...(bookingDeps.afterCommit === undefined ? {} : { afterCommit: bookingDeps.afterCommit }),
    }),
    unsubscribe: createUnsubscribeService({
      repository: createUnsubscribeRepository(prisma),
      secret: env.EMAIL_UNSUBSCRIBE_SECRET,
    }),
    questions: createQuestionService(questionRepository),
    publicPages: createPublicService({
      profiles,
      events: createPublicRepository(prisma),
      questions: questionRepository,
      views,
      vacationOf: (ownerId, timeZone) => vacations.publicFor(ownerId, timeZone),
    }),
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
    profile: createProfileService({ profiles, logger, onAvailabilityChange }),
    publicProfile: createPublicProfileService(profiles, views),
    views,
    avatars: createAvatarService({
      media,
      users,
      profiles,
      folder: env.CLOUDINARY_AVATAR_FOLDER,
      logger,
    }),
    background,
    csrf: createCsrf({ secret: resolveCsrfSecret(env), secureCookie: isSecureCookieEnv(env) }),
    auth: createAuthService({
      users,
      sessions,
      hasher,
      lockout,
      logger,
      googleEnabled: google.enabled,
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
    }),
    limiters: {
      signupIp: rateLimits.authSignupIp,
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
