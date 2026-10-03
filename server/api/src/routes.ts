import { Router } from 'express';

import type { AppDeps } from './app-deps';
import type { AppServices } from './app-services';
import { mount } from './lib/route-table';
import { requireAuth } from './middleware/require-auth';
import { requireOwner } from './middleware/require-owner';
import { createAccountController } from './modules/account/account.controller';
import { accountRoutes } from './modules/account/account.routes';
import { createAuthController } from './modules/auth/auth.controller';
import { authRoutes } from './modules/auth/auth.routes';
import { createEmailVerificationController } from './modules/auth/email-verification.controller';
import { googleAuthRoutes } from './modules/auth/google/google-auth.routes';
import { createPasswordResetController } from './modules/auth/password-reset.controller';
import { createAvailabilityController } from './modules/availability/controller';
import { availabilityRoutes, publicSlotsRoutes } from './modules/availability/routes';
import { avatarRoutes } from './modules/avatar/avatar.routes';
import { createManageController } from './modules/bookings/manage.controller';
import { manageRoutes } from './modules/bookings/manage.routes';
import { createOwnerBookingsController } from './modules/bookings/owner.controller';
import { ownerBookingRoutes } from './modules/bookings/owner.routes';
import { createPublicBookingsController } from './modules/bookings/public.controller';
import { publicBookingRoutes } from './modules/bookings/public.routes';
import { createUnsubscribeController } from './modules/email/unsubscribe.controller';
import { unsubscribeRoutes } from './modules/email/unsubscribe.routes';
import { createEventSettingsController } from './modules/event-types/event-settings.controller';
import { createEventTypesController } from './modules/event-types/event-types.controller';
import { createEventTypeViews } from './modules/event-types/event-types.mapper';
import { eventTypesRoutes } from './modules/event-types/event-types.routes';
import { createHoldsController } from './modules/holds/controller';
import { holdsRoutes } from './modules/holds/routes';
import { devFakeCalendarRoutes } from './modules/integrations/dev-fake.routes';
import { integrationsCallbackRoutes, integrationsRoutes } from './modules/integrations/routes';
import { metaRoutes } from './modules/meta/routes';
import { profileRoutes } from './modules/profile/profile.routes';
import { publicRoutes } from './modules/public/routes';
import { publicProfileRoutes } from './modules/public-profile/public-profile.routes';
import { createQuestionsController } from './modules/questions/controller';
import { questionsRoutes } from './modules/questions/routes';
import { createOverridesController } from './modules/schedules/overrides.controller';
import { createSchedulesController } from './modules/schedules/schedules.controller';
import { schedulesRoutes } from './modules/schedules/schedules.routes';

/**
 * Everything under /api/v1. Secure by default: only the routers mounted before the owner guard
 * (`/meta`, `/auth/*`, `/public/*`, `/email/unsubscribe/*`) are reachable anonymously; every other
 * path, including unknown ones, needs the owner session and a CSRF token for unsafe methods.
 * Attach nested routers with `mount()` so the route audit (route-audit.test.ts) can see them.
 */
export function apiRoutes(deps: AppDeps, services: AppServices): Router {
  const router = Router();

  // Public
  mount(router, '/', metaRoutes(deps.env.NODE_ENV));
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
      startLimiter: services.googleStartLimiter,
      views,
    }),
    limiters: services.limiters,
  });
  mount(router, '/auth', auth, csrf.protect);

  mount(router, '/public', publicProfileRoutes(services.publicProfile));
  const availability = createAvailabilityController(services.availability);
  mount(router, '/public', publicSlotsRoutes(availability, services.slotsLimiter));
  // After /users/:username and the slots route: a username never equals `users` (reserved).
  mount(
    router,
    '/public',
    holdsRoutes(createHoldsController(services.holds), services.holdLimiter),
  );
  mount(
    router,
    '/public',
    publicBookingRoutes(
      createPublicBookingsController(services.bookings, services.ics),
      services.bookingLimiter,
    ),
  );
  mount(
    router,
    '/public',
    manageRoutes(createManageController(services.manage), services.bookingLimiter),
  );
  mount(router, '/public', publicRoutes(services.publicPages, services.slotsLimiter));
  // Reminder unsubscribe (RFC 8058 one-click): anonymous and CSRF-free by design.
  mount(
    router,
    '/email',
    unsubscribeRoutes(
      createUnsubscribeController(services.unsubscribe),
      services.unsubscribeLimiter,
    ),
  );
  // Google redirects here; outcomes are redirects to the web app (see integrationsCallbackRoutes).
  mount(
    router,
    '/integrations/google',
    integrationsCallbackRoutes(services.calendarOAuth, deps.env),
  );

  // Owner only: everything below, including unknown paths. Auth runs before CSRF so anonymous
  // callers get 401, not 403.
  const owner = Router();
  owner.use(requireAuth, requireOwner, csrf.protect);
  mount(owner, '/me/avatar', avatarRoutes(services.avatars, services.avatarLimiter, views));
  mount(owner, '/me', accountRoutes(createAccountController(services.account, views)));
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
  );
  mount(owner, '/event-types', questionsRoutes(createQuestionsController(services.questions)));
  mount(
    owner,
    '/schedules',
    schedulesRoutes(
      createSchedulesController(services.schedules),
      createOverridesController(services.overrides),
    ),
  );
  mount(owner, '/availability', availabilityRoutes(availability));
  mount(
    owner,
    '/bookings',
    ownerBookingRoutes(createOwnerBookingsController(services.ownerBookings)),
  );
  mount(
    owner,
    '/integrations',
    integrationsRoutes({
      oauth: services.calendarOAuth,
      calendars: services.calendars,
      connectLimiter: services.calendarConnectLimiter,
      refreshLimiter: services.calendarRefreshLimiter,
    }),
  );
  const { fake } = services.calendarBackend;
  if (fake !== undefined && deps.env.NODE_ENV !== 'production') {
    mount(owner, '/dev/fake-calendar', devFakeCalendarRoutes(fake));
  }
  mount(owner, '/', profileRoutes(services.profile, services.usernameCheckLimiter, views));
  mount(router, '/', owner);
  return router;
}
