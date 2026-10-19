import { useQuery } from '@tanstack/react-query';
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  Clock,
  ExternalLink,
  LayoutDashboard,
  Link2,
  LogOut,
  Mail,
  MailWarning,
  Menu,
  Plug,
  Route,
  Settings,
} from 'lucide-react';
import * as React from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import type { Me } from '@scheduler/shared';
import {
  Avatar,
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

import '../styles/app-theme.css';

/**
 * Decision D5: unverified owners can use the dashboard; this banner nudges them. Multi-user: the
 * public booking page answers 404 until the email is verified, so the banner says so.
 */
function UnverifiedBanner({ email }: { email: string }) {
  const resend = useResendVerification();
  const message = resend.isSuccess
    ? `We sent a new verification link to ${email}.`
    : resend.isError
      ? formErrorMessage(resend.error)
      : `Your booking page stays hidden until you verify ${email}. Check your inbox for the link.`;
  return (
    <section
      aria-label="Email not verified"
      className="mb-8 flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex gap-3">
        <MailWarning
          className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300"
          aria-hidden="true"
        />
        <p aria-live="polite" className="text-sm">
          <strong className="font-semibold">Verify your email. </strong>
          {message}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="shrink-0 bg-card"
        disabled={resend.isPending || resend.isSuccess}
        onClick={() => {
          resend.mutate();
        }}
      >
        Resend email
      </Button>
    </section>
  );
}

function LogoutButton({ className }: { className?: string }) {
  const navigate = useNavigate();
  const logout = useLogout();
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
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

function Brand() {
  return (
    <Link to="/app" className="app-brand" aria-label="Schedulr">
      <span className="app-brand-mark">
        <CalendarDays aria-hidden="true" />
      </span>
      <span>
        Schedulr<span className="app-brand-dot">.</span>
      </span>
    </Link>
  );
}

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  adminOnly?: true;
  /** Phase 13: hidden from co-hosts (the routes redirect them too). */
  ownerOnly?: true;
}

/** Grouped by job: the day, then the meetings people book, then the account. */
const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Plan',
    items: [
      { label: 'Dashboard', href: '/app', icon: <LayoutDashboard />, ownerOnly: true },
      { label: 'Calendar', href: '/app/calendar', icon: <CalendarDays />, ownerOnly: true },
      { label: 'Availability', href: '/app/availability', icon: <Clock /> },
    ],
  },
  {
    label: 'Meetings',
    items: [
      { label: 'Event types', href: '/app/event-types', icon: <CalendarClock />, ownerOnly: true },
      { label: 'Bookings', href: '/app/bookings', icon: <CalendarCheck />, ownerOnly: true },
      { label: 'Links', href: '/app/links', icon: <Link2 />, ownerOnly: true },
      {
        label: 'Routing forms',
        href: '/app/routing-forms',
        icon: <Route />,
        ownerOnly: true,
      },
    ],
  },
  {
    label: 'Account',
    items: [
      // Multi-user: the delivery log covers every account's mail, so only the operator sees it.
      { label: 'Email', href: '/app/email', icon: <Mail />, adminOnly: true },
      { label: 'Integrations', href: '/app/integrations', icon: <Plug /> },
      { label: 'Settings', href: '/app/settings', icon: <Settings /> },
    ],
  },
];

const isCurrent = (href: string, pathname: string) =>
  href === '/app'
    ? pathname === '/app' || pathname === '/app/'
    : pathname === href || pathname.startsWith(`${href}/`);

function OwnerNav({ label, onNavigate }: { label: string; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const { data: me } = useQuery(meQueryOptions);
  const isAdmin = me?.isAdmin === true;
  const isCoHost = me?.role === 'CO_HOST';
  return (
    <nav aria-label={label} className="space-y-6">
      {navGroups.map((group) => {
        const items = group.items.filter(
          (item) => (isAdmin || item.adminOnly !== true) && (!isCoHost || item.ownerOnly !== true),
        );
        if (items.length === 0) return null;
        return (
          <div key={group.label} className="space-y-1">
            <p className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{group.label}</p>
            <ul className="space-y-0.5">
              {items.map((item) => (
                <li key={item.href}>
                  <Link
                    to={item.href}
                    className="app-nav-link"
                    aria-current={isCurrent(item.href, pathname) ? 'page' : undefined}
                    onClick={onNavigate}
                  >
                    {item.icon}
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** The signed-in person, with their public page one click away. */
function AccountCard({ me }: { me: Me }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-3">
      <Avatar src={me.avatarUrl} name={me.name} decorative className="h-9 w-9 text-sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{me.name}</p>
        {me.role === 'CO_HOST' ? (
          // Phase 13 (D1): co-hosts have no public page.
          <p className="truncate text-xs text-muted-foreground">Co-host</p>
        ) : (
          <a
            href={`/${me.username}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 truncate text-xs text-muted-foreground hover:text-primary hover:underline"
          >
            /{me.username}
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="sr-only">(your booking page, opens in a new tab)</span>
          </a>
        )}
      </div>
    </div>
  );
}

export function OwnerLayout() {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const { data: me } = useQuery(meQueryOptions);
  usePushSync();

  return (
    <div className="app-shell flex min-h-screen flex-col bg-background text-foreground lg:flex-row">
      {/* Desktop sidebar (>= 1024px) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:bg-background">
        <div className="flex h-16 items-center px-6">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <OwnerNav label="Owner navigation" />
        </div>
        {me && (
          <div className="border-t p-3">
            <AccountCard me={me} />
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur-xs supports-[backdrop-filter]:bg-background/85 sm:px-6 lg:justify-end">
          <div className="flex items-center gap-3 lg:hidden">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Open mobile menu">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="flex w-72 flex-col gap-0 bg-background p-0">
                <SheetHeader className="h-16 justify-center border-b px-6 text-left">
                  <SheetTitle asChild>
                    <div>
                      <Brand />
                    </div>
                  </SheetTitle>
                  <SheetDescription className="sr-only">Main navigation</SheetDescription>
                </SheetHeader>
                <div className="flex-1 overflow-y-auto px-3 py-4">
                  <OwnerNav
                    label="Mobile owner navigation"
                    onNavigate={() => {
                      setMobileOpen(false);
                    }}
                  />
                </div>
                {me && (
                  <div className="border-t p-3">
                    <AccountCard me={me} />
                  </div>
                )}
              </SheetContent>
            </Sheet>
            <Brand />
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <LogoutButton className="text-muted-foreground hover:text-foreground" />
          </div>
        </header>

        {me?.isAdmin && <EmailAlertBanner />}
        <main
          id="main"
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10"
        >
          {me && !me.emailVerified && <UnverifiedBanner email={me.email} />}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
