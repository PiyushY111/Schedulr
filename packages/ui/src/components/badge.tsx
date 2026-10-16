import type * as React from 'react';

import { cn } from '../lib/cn.ts';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'secondary' | 'outline' | 'success' | 'destructive';
  /** A live dot for states happening now (DevClub UI GlowingBadge); off for settled states. */
  pulse?: boolean;
}

/**
 * Status pill with DevClub UI's GlowingBadge treatment (`@devclubnst/ui`, MIT): a soft glow ring.
 * Class strings stay literal so Tailwind's scanner finds them.
 */
const variants: Record<NonNullable<BadgeProps['variant']>, string> = {
  default:
    'border-primary/30 bg-accent text-accent-foreground shadow-[0_0_12px_-2px_color-mix(in_oklch,var(--primary)_30%,transparent)]',
  secondary: 'border-border bg-secondary text-secondary-foreground',
  outline: 'border-border text-foreground',
  success:
    'border-success/30 bg-success/10 text-success shadow-[0_0_12px_-2px_color-mix(in_oklch,var(--success)_30%,transparent)]',
  destructive:
    'border-destructive/30 bg-destructive/10 text-destructive shadow-[0_0_12px_-2px_color-mix(in_oklch,var(--destructive)_30%,transparent)]',
};

export function Badge({
  className,
  variant = 'default',
  pulse = false,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        variants[variant],
        className,
      )}
      {...props}
    >
      {pulse && (
        <span className="relative flex size-1.5" aria-hidden="true">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
      )}
      {children}
    </span>
  );
}
