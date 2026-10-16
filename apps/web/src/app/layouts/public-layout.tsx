import { Calendar } from 'lucide-react';
import { Outlet, Link } from 'react-router-dom';

import { ThemeToggle } from '../../components/theme-toggle.tsx';

export function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-muted/30">
      <header className="flex h-16 items-center justify-between border-b bg-background px-4 sm:px-6">
        <Link
          to="/"
          className="flex items-center gap-2 font-semibold tracking-tight text-foreground text-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Calendar className="h-4 w-4" />
          </div>
          <span>Schedulr</span>
        </Link>
        <ThemeToggle />
      </header>
      <main id="main" className="flex flex-1 justify-center px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <div className="w-full max-w-4xl">
          <Outlet />
        </div>
      </main>
      <footer className="flex justify-center gap-4 border-t bg-background px-4 py-3 text-xs text-muted-foreground">
        <Link to="/privacy" className="rounded-sm hover:text-foreground hover:underline">
          Privacy
        </Link>
        <Link to="/terms" className="rounded-sm hover:text-foreground hover:underline">
          Terms
        </Link>
      </footer>
    </div>
  );
}
