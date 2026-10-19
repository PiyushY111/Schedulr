import { useQuery } from '@tanstack/react-query';
import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

import { Skeleton } from '@scheduler/ui';

import { PageHeader } from '../../../components/page-header.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';

/** `ownerOnly` sections are hidden from co-hosts (Phase 13); their routes redirect too. */
const SECTIONS = [
  { to: 'profile', label: 'Profile' },
  { to: 'preferences', label: 'Preferences' },
  { to: 'scheduling-rules', label: 'Scheduling rules', ownerOnly: true },
  { to: 'notifications', label: 'Notifications' },
  { to: 'team', label: 'Team', ownerOnly: true },
  { to: 'security', label: 'Security' },
];

export function SettingsLayout() {
  const { data: me } = useQuery(meQueryOptions);
  const sections = SECTIONS.filter((section) => me?.role !== 'CO_HOST' || !section.ownerOnly);
  return (
    <div>
      <PageHeader
        title="Settings"
        description="Your public profile, preferences, scheduling rules, notifications and account security."
      />
      <div className="flex flex-col gap-6 md:flex-row md:gap-10">
        {/* A horizontal, scrollable tab row on small screens; a side list from 768 px. */}
        <nav
          aria-label="Settings sections"
          className="-mx-4 overflow-x-auto border-b px-4 pb-3 md:sticky md:top-24 md:mx-0 md:w-52 md:shrink-0 md:self-start md:border-b-0 md:px-0 md:pb-0"
        >
          <ul className="flex gap-1 md:flex-col">
            {sections.map((section) => (
              <li key={section.to}>
                {/* NavLink sets aria-current="page", which the shared nav style keys on. */}
                <NavLink to={section.to} className="app-nav-link whitespace-nowrap">
                  {section.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 max-w-3xl flex-1 space-y-6">
          {/* Panes read `me` with useSuspenseQuery; a refetch suspends only this area. */}
          <Suspense
            fallback={
              <div role="status" aria-label="Loading settings">
                <Skeleton className="h-64 w-full rounded-xl" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
