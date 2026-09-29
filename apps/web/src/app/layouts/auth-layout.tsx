import { Calendar } from 'lucide-react';
import { Outlet, Link } from 'react-router-dom';

import { ThemeToggle } from '../../components/theme-toggle.tsx';

export function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-muted/40">
      <header className="flex h-16 items-center justify-between border-b bg-background px-6">
        <Link
          to="/"
          className="flex items-center gap-2 font-semibold tracking-tight text-foreground text-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Calendar className="h-4 w-4" />
          </div>
          <span>Scheduler</span>
        </Link>
        <ThemeToggle />
      </header>
      <main id="main" className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
