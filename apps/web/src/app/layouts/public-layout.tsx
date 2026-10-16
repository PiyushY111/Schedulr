import { CalendarDays } from 'lucide-react';
import { Outlet, Link, useLocation, useMatches } from 'react-router-dom';

import { MarketingLayout } from '../../components/marketing/site-chrome.tsx';
import { ThemeToggle } from '../../components/theme-toggle.tsx';
import { env } from '../../lib/env.ts';
import '../styles/app-theme.css';

/** A route with `handle: { wide: true }` (the landing page) gets a wider content column. */
const isWide = (handle: unknown) =>
  typeof handle === 'object' && handle !== null && (handle as { wide?: unknown }).wide === true;

const footerLink =
  'rounded-sm font-semibold hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function PublicLayout() {
  const { pathname } = useLocation();
  const wide = useMatches().some((match) => isWide(match.handle));
  const contact = env.VITE_CONTACT_EMAIL;

  if (['/', '/privacy', '/terms'].includes(pathname.replace(/\/$/, '') || '/')) {
    return <MarketingLayout />;
  }

  return (
    <div className="guest-shell flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="app-brand" aria-label="Schedulr home">
            <span className="app-brand-mark">
              <CalendarDays aria-hidden="true" />
            </span>
            <span>
              Schedulr<span className="app-brand-dot">.</span>
            </span>
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="flex flex-1 justify-center px-4 py-8 sm:px-6 sm:py-12">
        <div className={wide ? 'w-full max-w-6xl' : 'w-full max-w-4xl'}>
          <Outlet />
        </div>
      </main>
      <footer className="border-t px-4 py-5 text-sm text-muted-foreground">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-2 sm:flex-row">
          <p>Scheduled with Schedulr. A little less planning.</p>
          <nav aria-label="Legal" className="flex gap-5">
            <Link to="/privacy" className={footerLink}>
              Privacy
            </Link>
            <Link to="/terms" className={footerLink}>
              Terms
            </Link>
            {contact !== undefined && (
              <a href={`mailto:${contact}`} className={footerLink}>
                Contact
              </a>
            )}
          </nav>
        </div>
      </footer>
    </div>
  );
}
