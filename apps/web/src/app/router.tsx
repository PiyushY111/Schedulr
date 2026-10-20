import type { QueryClient } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import { ME_KEY } from '../features/auth/api.ts';
import {
  landingLoader,
  redirectIfAuthedLoader,
  requireAdminLoader,
  requireOwnerLoader,
  requireOwnerRoleLoader,
  signupLoader,
} from '../features/auth/loaders.ts';
import { queryClient as appQueryClient, onSessionLost } from '../lib/query-client.ts';
import { Forgot } from '../routes/auth/forgot.tsx';
import { Login } from '../routes/auth/login.tsx';
import { Reset } from '../routes/auth/reset.tsx';
import { Signup } from '../routes/auth/signup.tsx';
import { Verify } from '../routes/auth/verify.tsx';
import { NotFound } from '../routes/not-found.tsx';
import { Dashboard } from '../routes/owner/dashboard.tsx';
import { EventRoute } from '../routes/public/event.tsx';
import { Profile } from '../routes/public/profile.tsx';

import { AppLoading } from './app-loading.tsx';
import { AuthLayout } from './layouts/auth-layout.tsx';
import { OwnerLayout } from './layouts/owner-layout.tsx';
import { PublicLayout } from './layouts/public-layout.tsx';
import { RootLayout } from './layouts/root-layout.tsx';
import { RouteError } from './route-error.tsx';

/** Settings pages are lazy: they are not needed for the first paint of the app. */
const settingsRoutes = (queryClient: QueryClient): RouteObject => ({
  path: 'settings',
  lazy: async () => ({
    Component: (await import('../routes/owner/settings/layout.tsx')).SettingsLayout,
  }),
  children: [
    { index: true, element: <Navigate to="profile" replace /> },
    {
      path: 'profile',
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/profile.tsx')).ProfileSettings,
      }),
    },
    {
      path: 'preferences',
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/preferences.tsx')).PreferencesSettings,
      }),
    },
    {
      path: 'security',
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/security.tsx')).SecuritySettings,
      }),
    },
    {
      // Phase 9 M8: owner-wide limits, protected time and public holidays.
      path: 'scheduling-rules',
      loader: requireOwnerRoleLoader(queryClient),
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/scheduling-rules.tsx'))
          .SchedulingRulesSettings,
      }),
    },
    {
      // Phase 10: email wording (M2) and browser notifications (M4).
      path: 'notifications',
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/notifications.tsx'))
          .NotificationsSettings,
      }),
    },
    {
      path: 'notifications/templates/:trigger/:audience',
      loader: requireOwnerRoleLoader(queryClient),
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/notification-template.tsx'))
          .NotificationTemplateSettings,
      }),
    },
    {
      path: 'confirm-email',
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/confirm-email.tsx')).ConfirmEmail,
      }),
    },
    {
      // Phase 13 M0: co-hosts and invites (owner only).
      path: 'team',
      loader: requireOwnerRoleLoader(queryClient),
      lazy: async () => ({
        Component: (await import('../routes/owner/settings/team.tsx')).TeamSettings,
      }),
    },
  ],
});

/** Event types (M6/M7), lazy like settings. */
const eventTypeRoutes = (queryClient: QueryClient): RouteObject => ({
  path: 'event-types',
  loader: requireOwnerRoleLoader(queryClient),
  children: [
    {
      index: true,
      lazy: async () => ({
        Component: (await import('../routes/owner/event-types/index.tsx')).EventTypesPage,
      }),
    },
    {
      path: ':id',
      lazy: async () => ({
        Component: (await import('../routes/owner/event-types/editor.tsx')).EventTypeEditorPage,
      }),
    },
  ],
});

/** Availability (M8): schedules, weekly hours and date overrides. */
const availabilityRoutes = (queryClient: QueryClient): RouteObject => ({
  path: 'availability',
  children: [
    {
      index: true,
      lazy: async () => ({
        Component: (await import('../routes/owner/availability/index.tsx')).AvailabilityIndex,
      }),
    },
    {
      // The slot preview of the owner's event types.
      path: 'preview',
      loader: requireOwnerRoleLoader(queryClient),
      lazy: async () => ({
        Component: (await import('../features/availability-preview/components/preview-page.tsx'))
          .AvailabilityPreviewPage,
      }),
    },
    {
      path: ':scheduleId',
      lazy: async () => ({
        Component: (await import('../routes/owner/availability/schedule.tsx')).SchedulePage,
      }),
    },
  ],
});

export function createRoutes(queryClient: QueryClient): RouteObject[] {
  return [
    {
      path: '/',
      element: <RootLayout />,
      errorElement: <RouteError />,
      // Shown while the first route's data loads; quiet, so a fast load does not flash.
      hydrateFallbackElement: <AppLoading />,
      children: [
        {
          path: 'auth',
          element: <AuthLayout />,
          errorElement: <RouteError />,
          children: [
            { path: 'login', element: <Login />, loader: redirectIfAuthedLoader(queryClient) },
            { path: 'signup', element: <Signup />, loader: signupLoader(queryClient) },
            {
              // Phase 13 M0: the co-host invite link (works whether sign-up is open or not).
              path: 'invite/:token',
              lazy: async () => ({
                Component: (await import('../routes/auth/accept-invite.tsx')).AcceptInvite,
              }),
            },
            { path: 'verify', element: <Verify /> },
            { path: 'forgot', element: <Forgot /> },
            { path: 'reset', element: <Reset /> },
            {
              // F01: the code step after the password or Google (no loader: anonymous by design).
              path: '2fa',
              lazy: async () => ({
                Component: (await import('../routes/auth/two-factor.tsx')).TwoFactorChallenge,
              }),
            },
          ],
        },
        {
          path: 'app',
          element: <OwnerLayout />,
          errorElement: <RouteError />,
          loader: requireOwnerLoader(queryClient),
          children: [
            { index: true, element: <Dashboard />, loader: requireOwnerRoleLoader(queryClient) },
            eventTypeRoutes(queryClient),
            {
              // Phase 9 M9: day/week/month owner calendar. Co-hosts get it with hosted
              // bookings (Phase 13 M1); its quick actions are the owner's today.
              path: 'calendar',
              loader: requireOwnerRoleLoader(queryClient),
              lazy: async () => ({
                Component: (await import('../routes/owner/calendar.tsx')).CalendarRoute,
              }),
            },
            {
              path: 'bookings',
              loader: requireOwnerRoleLoader(queryClient),
              lazy: async () => ({
                Component: (await import('../routes/owner/bookings.tsx')).BookingsPage,
              }),
            },
            availabilityRoutes(queryClient),
            {
              // Phase 11 M5: one poll's results and finalize.
              path: 'polls/:id',
              loader: requireOwnerRoleLoader(queryClient),
              lazy: async () => ({
                Component: (await import('../routes/owner/poll.tsx')).PollPage,
              }),
            },
            {
              // Phase 13 M4: routing forms (owner only).
              path: 'routing-forms',
              loader: requireOwnerRoleLoader(queryClient),
              children: [
                {
                  index: true,
                  lazy: async () => ({
                    Component: (await import('../routes/owner/routing/index.tsx')).RoutingFormsPage,
                  }),
                },
                {
                  path: ':id',
                  lazy: async () => ({
                    Component: (await import('../routes/owner/routing/editor.tsx'))
                      .RoutingFormEditorPage,
                  }),
                },
              ],
            },
            {
              // Phase 11 M2: single-use links.
              path: 'links',
              loader: requireOwnerRoleLoader(queryClient),
              lazy: async () => ({
                Component: (await import('../routes/owner/links.tsx')).LinksPage,
              }),
            },
            {
              // Phase 10 M6/M7/M10: overview, message log, one email, suppressions, domain.
              path: 'email',
              loader: requireAdminLoader(queryClient),
              children: [
                {
                  index: true,
                  lazy: async () => ({
                    Component: (await import('../routes/owner/email/overview.tsx'))
                      .EmailOverviewPage,
                  }),
                },
                {
                  path: 'messages',
                  lazy: async () => ({
                    Component: (await import('../routes/owner/email/messages.tsx'))
                      .EmailMessagesPage,
                  }),
                },
                {
                  path: 'messages/:id',
                  lazy: async () => ({
                    Component: (await import('../routes/owner/email/message-detail.tsx'))
                      .EmailMessageDetailPage,
                  }),
                },
                {
                  path: 'suppressions',
                  lazy: async () => ({
                    Component: (await import('../routes/owner/email/suppressions.tsx'))
                      .EmailSuppressionsPage,
                  }),
                },
                {
                  // Phase 10 M10: the Email domain page.
                  path: 'domain',
                  lazy: async () => ({
                    Component: (await import('../routes/owner/email/domain.tsx')).EmailDomainPage,
                  }),
                },
              ],
            },
            {
              path: 'integrations',
              lazy: async () => ({
                Component: (
                  await import('../features/integrations/components/integrations-page.tsx')
                ).IntegrationsPage,
              }),
            },
            settingsRoutes(queryClient),
          ],
        },
        {
          // Invitee pages that are not under a username (the links in emails).
          element: <PublicLayout />,
          errorElement: <RouteError />,
          children: [
            {
              // Multi-user: the landing page; a signed-in owner goes straight to the app.
              index: true,
              handle: { wide: true },
              loader: landingLoader(queryClient),
              lazy: async () => ({
                Component: (await import('../routes/public/landing.tsx')).LandingRoute,
              }),
            },
            {
              path: 'booking/:uid/confirmed',
              lazy: async () => ({
                Component: (await import('../routes/public/confirmed.tsx')).ConfirmedRoute,
              }),
            },
            {
              path: 'manage/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/manage.tsx')).ManageRoute,
              }),
            },
            {
              // Phase 12 M2: the owner's one-click approve / decline links (confirm, then act).
              path: 'a/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/approval.tsx')).ApprovalRoute,
              }),
            },
            {
              // Phase 13 M6: a waitlist offer's claim link (`w` is a reserved username).
              path: 'w/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/waitlist-claim.tsx')).WaitlistClaimRoute,
              }),
            },
            {
              // Phase 13 M6: the "joined" email's leave link (`waitlist` is reserved).
              path: 'waitlist/leave/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/waitlist-leave.tsx')).WaitlistLeaveRoute,
              }),
            },
            {
              // Phase 10 M3: the built-in feedback page behind the follow-up email.
              path: 'f/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/feedback.tsx')).FeedbackRoute,
              }),
            },
            {
              // Phase 11 M2: a single-use link (the token is the credential).
              path: 'l/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/link.tsx')).LinkRoute,
              }),
            },
            {
              path: 'l/:token/book',
              lazy: async () => ({
                Component: (await import('../routes/public/link.tsx')).LinkBookRoute,
              }),
            },
            {
              // Phase 11 M6: one time from a shared-availability email (signed token).
              path: 'q/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/quick.tsx')).QuickRoute,
              }),
            },
            {
              // Phase 11 M4: a group-time poll; `v/:editToken` is a voter's own link.
              path: 'p/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/poll.tsx')).PollRoute,
              }),
            },
            {
              path: 'p/:token/v/:editToken',
              lazy: async () => ({
                Component: (await import('../routes/public/poll.tsx')).PollRoute,
              }),
            },
            {
              // Phase 8 M10: `privacy` and `terms` are reserved usernames.
              path: 'privacy',
              lazy: async () => ({
                Component: (await import('../routes/public/legal.tsx')).PrivacyRoute,
              }),
            },
            {
              path: 'terms',
              lazy: async () => ({
                Component: (await import('../routes/public/legal.tsx')).TermsRoute,
              }),
            },
            {
              // Phase 7: confirm page behind the reminder unsubscribe link.
              path: 'unsubscribe/:token',
              lazy: async () => ({
                Component: (await import('../routes/public/unsubscribe.tsx')).UnsubscribeRoute,
              }),
            },
          ],
        },
        {
          // Phase 12 M4: booking pages for embeds (framable only on the embed site).
          path: 'embed',
          lazy: async () => ({
            Component: (await import('../routes/embed/embed-layout.tsx')).EmbedLayout,
          }),
          errorElement: <RouteError />,
          children: [
            {
              path: 'booking/:uid/confirmed',
              lazy: async () => ({
                Component: (await import('../routes/public/confirmed.tsx')).ConfirmedRoute,
              }),
            },
            { path: ':username/:eventSlug', element: <EventRoute /> },
            {
              path: ':username/:eventSlug/book',
              lazy: async () => ({
                Component: (await import('../routes/public/book.tsx')).BookRoute,
              }),
            },
            {
              path: ':username/:eventSlug/waitlist',
              lazy: async () => ({
                Component: (await import('../routes/public/waitlist-join.tsx')).WaitlistJoinRoute,
              }),
            },
          ],
        },
        {
          path: ':username',
          element: <PublicLayout />,
          errorElement: <RouteError />,
          children: [
            { index: true, element: <Profile /> },
            {
              // Phase 13 M4: a routing form (`r` is a reserved event slug).
              path: 'r/:formSlug',
              lazy: async () => ({
                Component: (await import('../routes/public/routing-form.tsx')).RoutingFormRoute,
              }),
            },
            { path: ':eventSlug', element: <EventRoute /> },
            {
              path: ':eventSlug/book',
              lazy: async () => ({
                Component: (await import('../routes/public/book.tsx')).BookRoute,
              }),
            },
            {
              // Phase 13 M6: join the waitlist of a full time or day.
              path: ':eventSlug/waitlist',
              lazy: async () => ({
                Component: (await import('../routes/public/waitlist-join.tsx')).WaitlistJoinRoute,
              }),
            },
          ],
        },
        { path: '*', element: <NotFound /> },
      ],
    },
  ];
}

type AppRouter = Pick<ReturnType<typeof createBrowserRouter>, 'navigate' | 'state'>;

/** A request found the session gone: forget everything and ask to sign in again, keeping the page. */
export function registerSessionExpiry(queryClient: QueryClient, router: AppRouter): void {
  onSessionLost(queryClient, () => {
    const { pathname, search } = router.state.location;
    if (!pathname.startsWith('/app')) return;
    queryClient.clear();
    queryClient.setQueryData(ME_KEY, null);
    void router.navigate(`/auth/login?next=${encodeURIComponent(pathname + search)}`, {
      replace: true,
    });
  });
}

export const router = createBrowserRouter(createRoutes(appQueryClient));
registerSessionExpiry(appQueryClient, router);
