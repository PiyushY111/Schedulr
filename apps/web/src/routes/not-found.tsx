import { Compass } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

import { Button } from '@scheduler/ui';

import '../app/styles/app-theme.css';
import { BackToDashboard } from '../components/back-to-dashboard.tsx';

const OWNER_PATH = /^\/(app|auth)(\/|$)/;

export function NotFound() {
  const { pathname } = useLocation();
  return (
    <div className="guest-shell flex min-h-[60vh] items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-md rounded-xl border bg-card p-8 text-center">
        <div className="mx-auto mb-5 grid h-12 w-12 place-items-center rounded-full bg-accent text-primary">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-muted-foreground">Error 404</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">We can’t find that page</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The link may be mistyped, or the page was moved or removed. If someone sent it to you, ask
          them for a fresh link.
        </p>
        <div className="mt-6 flex justify-center empty:hidden">
          {OWNER_PATH.test(pathname) ? (
            <BackToDashboard />
          ) : (
            <Button asChild variant="outline">
              <Link to="/">Go to the Schedulr home page</Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
