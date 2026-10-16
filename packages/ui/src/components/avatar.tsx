import * as React from 'react';

import { cn } from '../lib/cn.ts';

export interface AvatarProps {
  src: string | null | undefined;
  /** The person's name: alt text, and initials when there is no image. */
  name: string;
  /** The name is already shown next to it: hide the avatar from assistive tech. */
  decorative?: boolean;
  className?: string | undefined;
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

export function Avatar({ src, name, decorative = false, className }: AvatarProps) {
  // Remember which URL failed: a new src (e.g. right after an upload) gets a fresh try.
  const [failedSrc, setFailedSrc] = React.useState<string>();
  const base = cn(
    'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary',
    className,
  );
  const label = decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name };

  if (src && src !== failedSrc) {
    return (
      <img
        src={src}
        alt={decorative ? '' : name}
        className={cn(base, 'object-cover')}
        onError={() => {
          setFailedSrc(src);
        }}
      />
    );
  }
  return (
    <span className={cn(base, 'font-semibold')} {...label}>
      {initialsOf(name)}
    </span>
  );
}
