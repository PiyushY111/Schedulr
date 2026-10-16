import type * as React from 'react';
import { NavLink } from 'react-router-dom';

import { PageHeader } from '../../../components/page-header.tsx';

const LINKS = [
  { to: '/app/email', label: 'Overview', end: true },
  { to: '/app/email/messages', label: 'Messages', end: false },
  { to: '/app/email/suppressions', label: 'Suppressions', end: false },
  { to: '/app/email/domain', label: 'Domain', end: false },
] as const;

/** Email → Overview | Messages | Suppressions | Domain. */
export function EmailNav() {
  return (
    <nav aria-label="Email" className="flex gap-1 overflow-x-auto border-b">
      {LINKS.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) =>
            `-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              isActive
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`
          }
        >
          {link.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The admin Email pages' shared top: the page title, what this tab is for, and the tabs. */
export function EmailHeader({
  description,
  actions,
}: {
  description: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-8 space-y-6">
      <PageHeader
        title="Email"
        description={description}
        actions={actions}
        className="mb-0 sm:mb-0"
      />
      <EmailNav />
    </div>
  );
}
