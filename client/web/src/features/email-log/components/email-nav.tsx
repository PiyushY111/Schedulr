import { NavLink } from 'react-router-dom';

const LINKS = [
  { to: '/app/email', label: 'Overview', end: true },
  { to: '/app/email/messages', label: 'Messages', end: false },
  { to: '/app/email/suppressions', label: 'Suppressions', end: false },
  { to: '/app/email/domain', label: 'Domain', end: false },
] as const;

/** Email → Messages | Suppressions. */
export function EmailNav() {
  return (
    <nav aria-label="Email" className="flex gap-1 border-b">
      {LINKS.map((link) => (
        <NavLink
          key={link.to}
          to={link.to}
          end={link.end}
          className={({ isActive }) =>
            `-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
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
