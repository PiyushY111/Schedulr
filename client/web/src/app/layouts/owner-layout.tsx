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
import { NavLink, Outlet, useNavigate } from 'react-router-dom';

import {
  Alert,
  Button,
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

/** Decision D5: unverified owners can use the dashboard; this banner nudges them. */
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
            : `Please verify ${email}. Check your inbox for the link.`}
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
  { label: 'Dashboard', href: '/app', icon: LayoutDashboard },
  { label: 'Calendar', href: '/app/calendar', icon: CalendarDays },
  { label: 'Event types', href: '/app/event-types', icon: CalendarClock },
  { label: 'Bookings', href: '/app/bookings', icon: CalendarCheck },
  { label: 'Links', href: '/app/links', icon: Link2 },
  { label: 'Availability', href: '/app/availability', icon: Clock },
  { label: 'Email', href: '/app/email', icon: Mail },
  { label: 'Integrations', href: '/app/integrations', icon: Plug },
  { label: 'Settings', href: '/app/settings', icon: Settings },
];

export function OwnerLayout() {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const { data: me } = useQuery(meQueryOptions);
  usePushSync();

  return (
    <div className="flex min-h-screen flex-col lg:flex-row bg-background">
      {/* Desktop fixed sidebar (>= 1024px) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-r lg:bg-card">
        <div className="flex h-16 items-center gap-2 border-b px-6">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Calendar className="h-4 w-4" />
          </div>
          <span className="font-semibold text-lg tracking-tight">Scheduler</span>
        </div>
        <nav aria-label="Owner navigation" className="flex-1 space-y-1 p-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.href}
                to={item.href}
                end={item.href === '/app'}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isActive
                      ? 'bg-secondary text-secondary-foreground font-semibold'
                      : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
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
                      Scheduler
                    </SheetTitle>
                    <SheetDescription className="sr-only">
                      Navigation drawer for mobile view
                    </SheetDescription>
                  </SheetHeader>
                  <nav aria-label="Mobile owner navigation" className="space-y-1 p-4">
                    {navItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.href}
                          to={item.href}
                          end={item.href === '/app'}
                          onClick={() => {
                            setMobileOpen(false);
                          }}
                          className={({ isActive }) =>
                            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              isActive
                                ? 'bg-secondary text-secondary-foreground font-semibold'
                                : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'
                            }`
                          }
                        >
                          <Icon className="h-4 w-4" />
                          <span>{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </nav>
                </SheetContent>
              </Sheet>
            </div>
            <div className="lg:hidden flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Calendar className="h-3.5 w-3.5" />
              </div>
              <span className="font-semibold tracking-tight">Scheduler</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>

        {/* Content body */}
        <EmailAlertBanner />
        <main id="main" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {me && !me.emailVerified && <UnverifiedBanner email={me.email} />}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
