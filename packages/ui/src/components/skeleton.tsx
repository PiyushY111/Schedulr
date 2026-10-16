import type * as React from 'react';

import { cn } from '../lib/cn.ts';

type SkeletonProps = React.HTMLAttributes<HTMLDivElement> & { 'aria-label'?: string };

export function Skeleton({ className, 'aria-label': ariaLabel, ...props }: SkeletonProps) {
  // A bare div may not carry aria-label; a labelled skeleton announces itself as loading status.
  return (
    <div
      role={ariaLabel === undefined ? undefined : 'status'}
      aria-label={ariaLabel}
      className={cn('animate-pulse rounded-md bg-muted', className)}
      {...props}
    />
  );
}
