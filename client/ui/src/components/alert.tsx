import type * as React from 'react';

import { cn } from '../lib/cn.ts';

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'destructive' | 'warning';
}

const variants: Record<NonNullable<AlertProps['variant']>, string> = {
  default: 'border-border bg-background text-foreground',
  destructive: 'border-destructive/50 bg-destructive/5 text-destructive',
  warning: 'border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200',
};

/** A message box. Pass `role="alert"` for errors that must be announced immediately. */
export function Alert({ className, variant = 'default', ...props }: AlertProps) {
  return (
    <div
      className={cn('rounded-lg border px-4 py-3 text-sm', variants[variant], className)}
      {...props}
    />
  );
}
