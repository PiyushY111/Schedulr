import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

import { cn, Skeleton } from '@scheduler/ui';

const SECTIONS = [
  { to: 'profile', label: 'Profile' },
  { to: 'preferences', label: 'Preferences' },
  { to: 'scheduling-rules', label: 'Scheduling rules' },
  { to: 'notifications', label: 'Notifications' },
  { to: 'security', label: 'Security' },
];

export function SettingsLayout() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Your public profile, preferences, scheduling rules, notifications and account security.
        </p>
      </div>
      <div className="flex flex-col gap-6 md:flex-row">
        {/* A horizontal, scrollable tab row on small screens; a side list from 768 px. */}
        <nav
          aria-label="Settings sections"
          className="-mx-4 overflow-x-auto px-4 md:mx-0 md:w-48 md:shrink-0 md:px-0"
        >
          <ul className="flex gap-1 md:flex-col">
            {SECTIONS.map((section) => (
              <li key={section.to}>
                <NavLink
                  to={section.to}
                  className={({ isActive }) =>
                    cn(
                      'block whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'bg-secondary text-secondary-foreground'
                        : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
                    )
                  }
                >
                  {section.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1 space-y-6">
          {/* Panes read `me` with useSuspenseQuery; a refetch suspends only this area. */}
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
