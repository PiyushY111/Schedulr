import { Slot } from '@radix-ui/react-slot';
import * as React from 'react';

import { cn } from '../lib/cn.ts';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
  size?: 'default' | 'sm' | 'lg' | 'icon';
}

/**
 * The filled variants carry DevClub UI's CandyButton finish (`@devclubnst/ui`, MIT): a radial
 * body, an inner top light, a specular rim and a press-in. Drawn with pseudo-elements so
 * `asChild` still gets exactly one child.
 */
const candy =
  'relative isolate overflow-hidden active:scale-[0.98] active:brightness-95 hover:brightness-110 ' +
  'shadow-[0_4px_16px_-6px_color-mix(in_oklch,var(--candy)_60%,transparent),inset_0_1px_3px_rgb(255_255_255/0.35),inset_0_-2px_4px_rgb(0_0_0/0.15)] ' +
  'bg-[radial-gradient(120%_80%_at_50%_70%,var(--candy)_0%,color-mix(in_oklch,var(--candy)_72%,black)_100%)] ' +
  'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-1/2 before:rounded-t-[inherit] before:bg-[linear-gradient(180deg,rgb(255_255_255/0.14),transparent)] ' +
  'after:pointer-events-none after:absolute after:inset-x-[15%] after:top-0 after:h-px after:bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.6),transparent)]';

const variantStyles: Record<NonNullable<ButtonProps['variant']>, string> = {
  default: `${candy} [--candy:var(--primary)] text-primary-foreground`,
  destructive: `${candy} [--candy:var(--destructive)] text-destructive-foreground`,
  outline:
    'border border-input bg-card hover:border-foreground/40 hover:bg-accent hover:text-accent-foreground shadow-xs',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
  link: 'text-primary underline-offset-4 hover:underline',
};

const sizeStyles: Record<NonNullable<ButtonProps['size']>, string> = {
  default: 'h-10 rounded-xl px-5 text-sm',
  sm: 'h-8 rounded-lg px-3.5 text-xs',
  lg: 'h-12 rounded-2xl px-7 text-base',
  icon: 'h-10 w-10 rounded-xl p-0',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(
          'inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold select-none transition-[color,background-color,border-color,filter,transform] duration-150 [&_svg]:size-4 [&_svg]:shrink-0',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'disabled:pointer-events-none disabled:opacity-50',
          variantStyles[variant],
          sizeStyles[size],
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
