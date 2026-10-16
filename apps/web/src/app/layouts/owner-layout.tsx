import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  Clock,
  LayoutDashboard,
  Link2,
  LogOut,
  Mail,
  Menu,
  Plug,
  Settings,
} from 'lucide-react';
import * as React from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import {
  Alert,
  Button,
  HookSidebar,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  toast,
} from '@scheduler/ui';

import { ThemeToggle } from '../../components/theme-toggle.tsx';
import { meQueryOptions, useLogout, useResendVerification } from '../../features/auth/api.ts';
import { EmailAlertBanner } from '../../features/email-log/components/alert-banner.tsx';
import { usePushSync } from '../../features/push/use-push-sync.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';

/**
 * Decision D5: unverified owners can use the dashboard; this banner nudges them. Multi-user: the
 * public booking page answers 404 until the email is verified, so the banner says so.
 */
function UnverifiedBanner({ email }: { email: string }) {
  const resend = useResendVerification();
  return (
    <Alert
      variant="warning"
      className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p aria-live="polite">
        {resend.isSuccess
          ? `We sent a new verification link to ${email}.`
          : resend.isError
            ? formErrorMessage(resend.error)
            : `Your booking page stays hidden until you verify ${email}. Check your inbox for the link.`}
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={resend.isPending || resend.isSuccess}
        onClick={() => {
          resend.mutate();
        }}
      >
        Resend email
      </Button>
    </Alert>
  );
}

function LogoutButton() {
  const navigate = useNavigate();
  const logout = useLogout();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={logout.isPending}
      onClick={() => {
        logout.mutate(undefined, {
          onSuccess: () => {
            void navigate('/auth/login', { replace: true });
          },
          onError: () => {
            toast.error('Could not log out. Please try again.');
          },
        });
      }}
    >
      <LogOut className="h-4 w-4" aria-hidden="true" />
      <span>Log out</span>
    </Button>
  );
}

const navItems = [
  { label: 'Dashboard', href: '/app', icon: <LayoutDashboard /> },
  { label: 'Calendar', href: '/app/calendar', icon: <CalendarDays /> },
  { label: 'Event types', href: '/app/event-types', icon: <CalendarClock /> },
  { label: 'Bookings', href: '/app/bookings', icon: <CalendarCheck /> },
  { label: 'Links', href: '/app/links', icon: <Link2 /> },
  { label: 'Availability', href: '/app/availability', icon: <Clock /> },
  // Multi-user: the delivery log covers every account's mail, so only the operator sees it.
  { label: 'Email', href: '/app/email', icon: <Mail />, adminOnly: true },
  { label: 'Integrations', href: '/app/integrations', icon: <Plug /> },
  { label: 'Settings', href: '/app/settings', icon: <Settings /> },
];

type NavItem = (typeof navItems)[number];

const visibleNavItems = (isAdmin: boolean): NavItem[] =>
  navItems.filter((item) => isAdmin || !('adminOnly' in item));

/** The section the URL is in: the longest matching prefix; Dashboard only on `/app` itself. */
function activeNavIndex(items: readonly NavItem[], pathname: string): number {
  let best = -1;
  items.forEach((item, index) => {
    const matches =
      item.href === '/app'
        ? pathname === '/app' || pathname === '/app/'
        : pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (matches && (best < 0 || item.href.length > (items[best]?.href.length ?? 0))) best = index;
  });
  return best;
}

/** DevClub UI HookSidebar wired to react-router. */
function OwnerNav({ label, onNavigate }: { label: string; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const { data: me } = useQuery(meQueryOptions);
  const items = visibleNavItems(me?.isAdmin === true);
  return (
    <HookSidebar
      label={label}
      items={items}
      activeIndex={activeNavIndex(items, pathname)}
      onNavigate={onNavigate}
      renderLink={(item, props) => <Link to={item.href} {...props} />}
    />
  );
}

export function OwnerLayout() {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const { data: me } = useQuery(meQueryOptions);
  usePushSync();

  return (
    <div className="flex min-h-screen flex-col lg:flex-row bg-background">
      {/* Desktop fixed sidebar (>= 1024px) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:flex-col lg:gap-4 lg:border-r lg:bg-card/60">
        <div className="flex h-16 items-center gap-2 border-b px-6">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Calendar className="h-4 w-4" />
          </div>
          <span className="font-semibold text-lg tracking-tight">Schedulr</span>
        </div>
        <div className="px-4">
          <OwnerNav label="Owner navigation" />
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b bg-background/95 px-4 sm:px-6 backdrop-blur-xs">
          <div className="flex items-center gap-3">
            {/* Mobile Sheet drawer trigger (< 1024px) */}
            <div className="lg:hidden">
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Open mobile menu">
                    <Menu className="h-5 w-5" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-64 p-0">
                  <SheetHeader className="h-16 border-b px-6 flex flex-row items-center gap-2 text-left space-y-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                      <Calendar className="h-4 w-4" />
                    </div>
                    <SheetTitle className="text-lg font-semibold tracking-tight">
                      Schedulr
                    </SheetTitle>
                    <SheetDescription className="sr-only">
                      Navigation drawer for mobile view
                    </SheetDescription>
                  </SheetHeader>
                  <div className="p-4">
                    <OwnerNav
                      label="Mobile owner navigation"
                      onNavigate={() => {
                        setMobileOpen(false);
                      }}
                    />
                  </div>
                </SheetContent>
              </Sheet>
            </div>
            <div className="lg:hidden flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Calendar className="h-3.5 w-3.5" />
              </div>
              <span className="font-semibold tracking-tight">Schedulr</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>

        {/* Content body */}
        {me?.isAdmin && <EmailAlertBanner />}
        <main id="main" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {me && !me.emailVerified && <UnverifiedBanner email={me.email} />}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
