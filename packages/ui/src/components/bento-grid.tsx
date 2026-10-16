/**
 * BentoGrid, ported from DevClub UI (`@devclubnst/ui` registry, MIT). Changes: theme tokens instead
 * of fixed zinc/blue, a `children` slot so tiles hold live content (a counter, a list), no hover lift.
 */
import * as React from 'react';

import { cn } from '../lib/cn.ts';

export type BentoGridProps = React.HTMLAttributes<HTMLDivElement>;

export function BentoGrid({ className, ...props }: BentoGridProps) {
  return (
    <div className={cn('grid w-full grid-cols-1 gap-4 md:grid-cols-3', className)} {...props} />
  );
}

export interface BentoCardProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  colSpan?: 1 | 2 | 3;
  /** Draws attention to a tile that needs action (accent border). */
  tone?: 'default' | 'attention';
}

const SPAN = { 1: 'md:col-span-1', 2: 'md:col-span-2', 3: 'md:col-span-3' } as const;

export function BentoCard({
  className,
  title,
  description,
  icon,
  colSpan = 1,
  tone = 'default',
  children,
  ...props
}: BentoCardProps) {
  const titleId = React.useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'flex flex-col gap-3 rounded-2xl border bg-card p-5 text-card-foreground shadow-xs',
        tone === 'attention' && 'border-primary/40 bg-accent/50',
        SPAN[colSpan],
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-2">
        {icon !== undefined && (
          <span className="text-muted-foreground [&_svg]:size-4" aria-hidden="true">
            {icon}
          </span>
        )}
        <h2 id={titleId} className="text-sm font-medium text-muted-foreground">
          {title}
        </h2>
      </div>
      {children}
      {description !== undefined && (
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      )}
    </section>
  );
}
