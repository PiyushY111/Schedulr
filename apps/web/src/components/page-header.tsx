import type * as React from 'react';

import { cn } from '@scheduler/ui';

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** The page's actions: at most one primary button (DESIGN.md). */
  actions?: React.ReactNode;
  /** A line above the title, e.g. a back link or the date. */
  kicker?: React.ReactNode;
  className?: string;
}

/** The one `h1` of an app page, with its description and actions. */
export function PageHeader({ title, description, actions, kicker, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'mb-8 flex flex-col gap-4 sm:mb-10 md:flex-row md:items-end md:justify-between',
        className,
      )}
    >
      <div className="min-w-0 space-y-1.5">
        {kicker !== undefined && (
          <div className="text-sm font-semibold text-muted-foreground">{kicker}</div>
        )}
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight text-balance sm:text-[2.125rem]">
          {title}
        </h1>
        {description !== undefined && (
          <p className="max-w-prose text-muted-foreground">{description}</p>
        )}
      </div>
      {actions !== undefined && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

interface SectionHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  id?: string;
  className?: string;
}

/** An `h2` with a short description, for complex pages. */
export function SectionHeader({ title, description, actions, id, className }: SectionHeaderProps) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0 space-y-1">
        <h2 id={id} className="text-xl font-bold tracking-tight">
          {title}
        </h2>
        {description !== undefined && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions}
    </div>
  );
}

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
  /** The next useful action. */
  action?: React.ReactNode;
  className?: string;
}

/** Says what is missing and offers the next step. */
export function EmptyState({ icon, title, children, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center rounded-xl border border-dashed bg-card/60 px-6 py-12 text-center',
        className,
      )}
    >
      {icon !== undefined && (
        <div className="mb-4 grid h-11 w-11 place-items-center rounded-full bg-accent text-primary [&_svg]:h-5 [&_svg]:w-5">
          {icon}
        </div>
      )}
      <p className="text-base font-semibold">{title}</p>
      {children !== undefined && (
        <div className="mt-1 max-w-sm text-sm text-muted-foreground">{children}</div>
      )}
      {action !== undefined && <div className="mt-5">{action}</div>}
    </div>
  );
}
