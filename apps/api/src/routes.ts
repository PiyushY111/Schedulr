import { Router } from 'express';

import type { AppDeps } from './app-deps';
import type { AppServices } from './app-services';
import { systemClock } from './lib/clock';
import { ipKey } from './lib/ip';
import { mount } from './lib/route-table';
import { rateLimit } from './middleware/rate-limit';
import { requireAdmin } from './middleware/require-admin';
import { requireAuth } from './middleware/require-auth';
import { requireOwner } from './middleware/require-owner';
import { requireRecentAuth } from './middleware/require-recent-auth';
import { requireOwnerUnless } from './middleware/require-role';
import { createAccountDeletionController } from './modules/account/account-deletion.controller';
import { createAccountController } from './modules/account/account.controller';
import { accountRoutes } from './modules/account/account.routes';
import { createApprovalsController } from './modules/approvals/approvals.controller';
import { ownerApprovalRoutes, publicApprovalRoutes } from './modules/approvals/approvals.routes';
import { createAcceptInviteController } from './modules/auth/accept-invite.controller';
import { createAuthController } from './modules/auth/auth.controller';
import { authRoutes } from './modules/auth/auth.routes';
import { createEmailVerificationController } from './modules/auth/email-verification.controller';
import { googleAuthRoutes } from './modules/auth/google/google-auth.routes';
import { createPasswordResetController } from './modules/auth/password-reset.controller';
import { createTwoFactorController } from './modules/auth/two-factor/two-factor.controller';
import { twoFactorRoutes } from './modules/auth/two-factor/two-factor.routes';
import { createAvailabilityController } from './modules/availability/controller';
import { availabilityRoutes, publicSlotsRoutes } from './modules/availability/routes';
import { avatarRoutes, publicAvatarRoutes } from './modules/avatar/avatar.routes';
import { createManageController } from './modules/bookings/manage.controller';
import { manageRoutes } from './modules/bookings/manage.routes';
import { createOwnerBookingsController } from './modules/bookings/owner.controller';
import { ownerBookingRoutes } from './modules/bookings/owner.routes';
import { createPublicBookingsController } from './modules/bookings/public.controller';
import { publicBookingRoutes } from './modules/bookings/public.routes';
import { reassignRoutes, teamBookingsRoutes } from './modules/bookings/round-robin/reassign.routes';
import { cspReportRoutes } from './modules/csp-reports/routes';
import { createUnsubscribeController } from './modules/email/unsubscribe.controller';
import { unsubscribeRoutes } from './modules/email/unsubscribe.routes';
import { emailAdminRoutes } from './modules/email-admin/email-admin.routes';
import { emailDomainsRoutes } from './modules/email-domains/email-domains.routes';
import { createEventSettingsController } from './modules/event-types/event-settings.controller';
import { createEventTypesController } from './modules/event-types/event-types.controller';
import { createEventTypeViews } from './modules/event-types/event-types.mapper';
import { eventTypesRoutes } from './modules/event-types/event-types.routes';
import { eventHostsRoutes } from './modules/event-types/hosts/hosts.routes';
import { feedbackRoutes } from './modules/feedback/feedback.routes';
import { createGlobalRulesController } from './modules/global-rules/global-rules.controller';
import { globalRulesRoutes } from './modules/global-rules/global-rules.routes';
import { createHoldsController } from './modules/holds/controller';
import { holdsRoutes } from './modules/holds/routes';
import { createHolidaysController } from './modules/holidays/holidays.controller';
import { holidaysRoutes } from './modules/holidays/holidays.routes';
import { devFakeCalendarRoutes } from './modules/integrations/dev-fake.routes';
import { integrationsCallbackRoutes, integrationsRoutes } from './modules/integrations/routes';
import { metaRoutes } from './modules/meta/routes';
import { notificationPreferencesRoutes } from './modules/notification-preferences/notification-preferences.routes';
import { createNotificationTemplatesController } from './modules/notification-templates/notification-templates.controller';
import { notificationTemplatesRoutes } from './modules/notification-templates/notification-templates.routes';
import { createOwnerCalendarController } from './modules/owner-calendar/controller';
import { ownerCalendarRoutes } from './modules/owner-calendar/routes';
import { createPollsController, createPublicPollsController } from './modules/polls/controller';
import { pollsRoutes, publicPollRoutes } from './modules/polls/routes';
import { profileRoutes } from './modules/profile/profile.routes';
import { publicRoutes } from './modules/public/routes';
import { publicProfileRoutes } from './modules/public-profile/public-profile.routes';
import { pushRoutes } from './modules/push/push.routes';
import { createQuestionsController } from './modules/questions/controller';
import { questionsRoutes } from './modules/questions/routes';
import { rescheduleRequestRoutes } from './modules/reschedule-requests/reschedule-requests.routes';
import { publicRoutingRoutes, routingFormsRoutes } from './modules/routing/routing.routes';
import { createOverridesController } from './modules/schedules/overrides.controller';
import { createSchedulesController } from './modules/schedules/schedules.controller';
import { schedulesRoutes } from './modules/schedules/schedules.routes';
import { shareRoutes } from './modules/share/share.routes';
import {
  createPublicSnippetsController,
  createShareSnippetsController,
} from './modules/share-snippets/controller';
import { publicSnippetRoutes, shareSnippetsRoutes } from './modules/share-snippets/routes';
import {
  createLinksController,
  createPublicLinksController,
} from './modules/single-use-links/controller';
import { linksRoutes, oneOffRoutes, publicLinkRoutes } from './modules/single-use-links/routes';
import { createTeamController } from './modules/team/team.controller';
import { teamRoutes } from './modules/team/team.routes';
import { trackingRoutes } from './modules/tracking/tracking.routes';
import { createVacationsController } from './modules/vacations/vacations.controller';
import { vacationsRoutes } from './modules/vacations/vacations.routes';
import {
  createOwnerWaitlistController,
  createPublicWaitlistController,
} from './modules/waitlist/waitlist.controller';
import { ownerWaitlistRoutes, publicWaitlistRoutes } from './modules/waitlist/waitlist.routes';

/** Anonymous prefixes: all of them share the coarse per-IP ceiling (Phase 8 M1 `global-ip`). */
export const ANONYMOUS_PREFIXES = [
  '/meta',
  '/auth',
  '/public',
  '/email',
  '/csp-reports',
  '/integrations/google/callback',
];

const userKey = (req: { auth?: { userId: string } }) => req.auth?.userId ?? 'anonymous';

/**
 * Everything under /api/v1. Secure by default: only the routers mounted before the session guard
 * (`/meta`, `/auth/*`, `/public/*`, `/email/unsubscribe/*`, `/email/t/*`, `/csp-reports`) are reachable
 * anonymously; every other path, including unknown ones, needs a session and a CSRF token for
 * unsafe methods. Phase 13: owner-only routers add `requireOwner`; co-hosts reach only their own
 * account, calendars and availability (co-host-guard.test.ts holds the list). Attach nested
 * routers with `mount()` so the route audit (route-audit.test.ts) can see them; every anonymous
 * route also needs its own rate limit (rate-limit-audit.test.ts).
 */
export function apiRoutes(deps: AppDeps, services: AppServices): Router {
  const router = Router();
  const limits = services.rateLimits;
  const approvalsController = createApprovalsController(services.approvals, services.ownerBookings);
  const clock = deps.clock ?? systemClock;
  // Phase 8 M3: one guard instance for every sensitive owner route (rate-limit-audit style test).
  const recentAuth = requireRecentAuth({ clock });
  router.use(ANONYMOUS_PREFIXES, rateLimit(limits.globalIp, ipKey));

  // Public
  mount(router, '/', metaRoutes(deps.env.NODE_ENV, deps.env.RENDER_GIT_COMMIT ?? null));
  const { csrf, views } = services;
  const auth = authRoutes({
    csrf,
    auth: createAuthController({ auth: services.auth, csrf, env: deps.env, views }),
    emailVerification: createEmailVerificationController(services.emailVerification, views),
    passwordReset: createPasswordResetController({
      service: services.passwordReset,
      background: services.background,
      csrf,
      env: deps.env,
      views,
    }),
    google: googleAuthRoutes({
      google: services.google,
      csrf,
      env: deps.env,
      startLimiter: limits.authGoogleStartIp,
      clock,
      views,
    }),
    twoFactor: twoFactorRoutes({
      controller: createTwoFactorController({
        twoFactor: services.twoFactor,
        csrf,
        env: deps.env,
        views,
      }),
      clock,
      codeLimiter: services.rateLimits.authTwoFactorIp,
    }),
    invites: createAcceptInviteController({
      service: services.acceptInvite,
      csrf,
      env: deps.env,
      views,
    }),
    limiters: services.limiters,
    botGuard: services.botGuard,
  });
  mount(router, '/auth', auth, csrf.protect);

  // Phase 13 M4: first under /public (`routing` is a reserved username).
  mount(
    router,
    '/public',
    publicRoutingRoutes(services.publicRouting, {
      view: limits.publicRoutingViewIp,
      submit: limits.publicRoutingSubmitIp,
    }),
  );
  mount(router, '/public', publicProfileRoutes(services.publicProfile, limits.publicProfileIp));
  mount(router, '/public', publicAvatarRoutes(services.avatars, limits.publicAvatarIp));
  // Phase 13 M6: before the snippet and single-use link routes (it passes on their
  // `POST /bookings`) and before `/:username/…` (`w`, `waitlist` are reserved usernames).
  mount(
    router,
    '/public',
    publicWaitlistRoutes(createPublicWaitlistController(services.waitlist, services.bookings), {
      joinIp: limits.publicWaitlistJoinIp,
      token: limits.publicWaitlistToken,
      ip: limits.publicWaitlistIp,
      bookingIp: limits.publicBookingCreateIp,
    }),
  );
  // Phase 11 M6: before the single-use link routes (it passes on their `POST /bookings`) and
  // before `/:username/…` (`q` is a reserved username).
  mount(
    router,
    '/public',
    publicSnippetRoutes(
      createPublicSnippetsController(services.shareSnippets, services.bookings, services.botGuard),
      {
        token: limits.publicSnippetToken,
        ip: limits.publicSnippetIp,
        bookingIp: limits.publicBookingCreateIp,
      },
    ),
  );
  // Phase 11 M2: before `/:username/:eventSlug/slots` (`links` is a reserved username too).
  mount(
    router,
    '/public',
    publicLinkRoutes(
      createPublicLinksController(services.singleUseLinks, services.bookings, services.botGuard),
      {
        token: limits.publicLinkToken,
        ip: limits.publicLinkIp,
        bookingIp: limits.publicBookingCreateIp,
      },
    ),
  );
  // Phase 11 M4: before `/:username/:eventSlug` (`polls` is a reserved username too).
  mount(
    router,
    '/public',
    publicPollRoutes(createPublicPollsController(services.polls), {
      token: limits.publicPollToken,
      ip: limits.publicPollIp,
      voteIp: limits.publicPollVoteIp,
    }),
  );
  const manageLimiters = { token: limits.publicManageToken, ip: limits.publicManageIp };
  // Before `/:username/:eventSlug/slots`, which would otherwise take `/manage/:token/slots`.
  mount(router, '/public', manageRoutes(createManageController(services.manage), manageLimiters));
  const availability = createAvailabilityController(services.availability);
  mount(router, '/public', publicSlotsRoutes(availability, limits.publicSlotsIp));
  // After /users/:username and the slots route: a username never equals `users` (reserved).
  mount(router, '/public', holdsRoutes(createHoldsController(services.holds), limits.publicHoldIp));
  mount(
    router,
    '/public',
    publicBookingRoutes(createPublicBookingsController(services.bookings, services.ics), {
      createIp: limits.publicBookingCreateIp,
      previewIp: limits.publicSeriesPreviewIp,
      manage: manageLimiters,
    }),
  );
  // Phase 10 M3: the follow-up's feedback page and the "pick a new time" prefill.
  const feedbackLimiters = { token: limits.publicFeedbackToken, ip: limits.publicFeedbackIp };
  mount(router, '/public', feedbackRoutes(services.feedback, feedbackLimiters));
  // Phase 12 M2: the owner's one-click approve/decline links (confirm page, then POST).
  mount(
    router,
    '/public',
    publicApprovalRoutes(
      approvalsController,
      { token: limits.publicApprovalToken, ip: limits.publicApprovalIp },
      deps.env.WEB_PUBLIC_URL,
    ),
  );
  mount(router, '/public', rescheduleRequestRoutes(services.rescheduleRequests, manageLimiters));
  // Phase 12 M5: before the profile/event pages (`qr.svg`, `og.png`, `meta.json` have dots).
  mount(router, '/public', shareRoutes(services.share, limits.publicShareIp));
  mount(
    router,
    '/public',
    publicRoutes(services.publicPages, limits.publicProfileIp, services.botGuard),
  );
  // Reminder unsubscribe (RFC 8058 one-click): anonymous and CSRF-free by design.
  mount(
    router,
    '/email',
    unsubscribeRoutes(createUnsubscribeController(services.unsubscribe), limits.emailUnsubscribeIp),
  );
  // Open pixel and click redirects (Phase 10 M8): the signed token names a stored link.
  mount(router, '/email', trackingRoutes(services.tracking, limits.emailTrackingIp, deps.logger));
  // Browsers POST violation reports here (Phase 8 M0): no cookies, no CSRF token.
  mount(router, '/', cspReportRoutes(services.cspReports, limits.cspReportsIp));
  // Google redirects here; outcomes are redirects to the web app (see integrationsCallbackRoutes).
  mount(
    router,
    '/integrations/google',
    integrationsCallbackRoutes(services.calendarOAuth, deps.env),
  );

  // Signed in: everything below, including unknown paths. Auth runs before CSRF so anonymous
  // callers get 401, not 403. Routers given `requireOwner` answer 403 to co-hosts.
  const owner = Router();
  owner.use(requireAuth, rateLimit(limits.ownerApiUser, userKey), csrf.protect);
  mount(owner, '/me/avatar', avatarRoutes(services.avatars, limits.ownerAvatarUser, views));
  mount(
    owner,
    '/me',
    accountRoutes(
      createAccountController(services.account, views),
      {
        email: limits.authEmailSendEmail,
        ip: limits.authEmailSendIp,
      },
      recentAuth,
      createAccountDeletionController(services.accountDeletion, { env: deps.env, csrf }),
    ),
  );
  mount(
    owner,
    '/event-types',
    eventTypesRoutes(
      createEventTypesController(
        services.eventTypes,
        createEventTypeViews(deps.env.WEB_PUBLIC_URL),
      ),
      createEventSettingsController(services.eventSettings),
    ),
    requireOwner,
  );
  mount(
    owner,
    '/event-types',
    questionsRoutes(createQuestionsController(services.questions)),
    requireOwner,
  );
  mount(owner, '/event-types', eventHostsRoutes(services.eventHosts), requireOwner);
  // Phase 13 M6: an event's waitlist (owner role).
  mount(
    owner,
    '/event-types',
    ownerWaitlistRoutes(createOwnerWaitlistController(services.waitlist)),
    requireOwner,
  );
  mount(owner, '/routing-forms', routingFormsRoutes(services.routing), requireOwner);
  mount(
    owner,
    '/schedules',
    schedulesRoutes(
      createSchedulesController(services.schedules),
      createOverridesController(services.overrides),
    ),
  );
  // The slot preview of the owner's own event types.
  mount(owner, '/availability', availabilityRoutes(availability), requireOwner);
  mount(
    owner,
    '/global-rules',
    globalRulesRoutes(createGlobalRulesController(services.globalRules)),
    requireOwner,
  );
  const linksController = createLinksController(services.singleUseLinks);
  mount(owner, '/links', linksRoutes(linksController), requireOwner);
  mount(owner, '/one-off-meetings', oneOffRoutes(linksController), requireOwner);
  mount(owner, '/polls', pollsRoutes(createPollsController(services.polls)), requireOwner);
  mount(
    owner,
    '/share-snippets',
    shareSnippetsRoutes(createShareSnippetsController(services.shareSnippets)),
    requireOwner,
  );
  mount(owner, '/holidays', holidaysRoutes(createHolidaysController(services.holidays)));
  mount(owner, '/vacations', vacationsRoutes(createVacationsController(services.vacations)));
  mount(
    owner,
    '/notification-templates',
    notificationTemplatesRoutes(
      createNotificationTemplatesController(services.notificationTemplates),
      limits.ownerTemplatePreviewUser,
    ),
    requireOwner,
  );
  mount(owner, '/push', pushRoutes(services.push, limits.ownerPushTestUser));
  // Phase 10 M9: before `/email` so `/email/domains/*` is not taken for a message-log path.
  // Multi-user: sending domains and the Email section (every user's mail) are the operator's.
  mount(
    owner,
    '/email/domains',
    emailDomainsRoutes({
      domains: services.emailDomains,
      recheckLimiter: limits.ownerDomainRecheckUser,
      rotateLimiter: limits.ownerDkimRotateUser,
      recentAuth,
    }),
    requireOwner,
    requireAdmin,
  );
  mount(
    owner,
    '/email',
    emailAdminRoutes({
      ...services.emailAdmin,
      resendLimiter: limits.ownerEmailResendUser,
      recentAuth,
    }),
    requireOwner,
    requireAdmin,
  );
  mount(
    owner,
    '/notification-preferences',
    notificationPreferencesRoutes(services.notificationPreferences),
  );
  mount(
    owner,
    '/calendar',
    ownerCalendarRoutes(createOwnerCalendarController(services.ownerCalendar)),
  );
  // Co-hosts read the bookings they host; acting on them and the CSV export stay the owner's.
  // Both /bookings routers take the same guard: a mount's guard runs for every /bookings path.
  const coHostReadsBookings = requireOwnerUnless(
    (req) => req.method === 'GET' && req.path !== '/export.csv',
  );
  mount(owner, '/bookings', ownerApprovalRoutes(approvalsController), coHostReadsBookings);
  mount(
    owner,
    '/bookings',
    ownerBookingRoutes(
      createOwnerBookingsController(
        services.ownerBookings,
        services.bookings,
        services.bookingActions,
        services.bookingExport,
        clock,
      ),
    ),
    coHostReadsBookings,
  );
  // Phase 13 M3: owner only (a POST, so the co-host read exception never applies).
  mount(
    owner,
    '/bookings',
    reassignRoutes(services.reassign, services.ownerBookings),
    coHostReadsBookings,
  );
  mount(
    owner,
    '/integrations',
    integrationsRoutes({
      oauth: services.calendarOAuth,
      calendars: services.calendars,
      connectLimiter: limits.ownerCalendarConnectUser,
      refreshLimiter: limits.ownerCalendarRefreshUser,
      recentAuth,
    }),
  );
  const { fake } = services.calendarBackend;
  if (fake !== undefined && deps.env.NODE_ENV !== 'production') {
    mount(owner, '/dev/fake-calendar', devFakeCalendarRoutes(fake));
  }
  mount(
    owner,
    '/team',
    teamRoutes(createTeamController(services.team), limits.ownerTeamInviteUser),
    requireOwner,
  );
  mount(owner, '/team', teamBookingsRoutes(services.reassign), requireOwner);
  mount(owner, '/', profileRoutes(services.profile, limits.ownerUsernameCheckIp, views));
  mount(router, '/', owner);
  return router;
}
