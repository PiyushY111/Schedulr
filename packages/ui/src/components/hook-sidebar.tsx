/**
 * HookSidebar, ported from DevClub UI (`@devclubnst/ui` registry, MIT): a rail that travels to the
 * current item and hooks into it, with a dashed preview rail on hover/focus. Changes: router
 * agnostic (`renderLink` instead of next/link), the caller decides the active item, theme tokens
 * (accent rail), optional icons, larger targets.
 */
import { motion, useReducedMotion } from 'motion/react';
import * as React from 'react';

import { cn } from '../lib/cn.ts';

const CORNER = 6;
const DASH = 'repeating-linear-gradient(to top, transparent 0 2px, currentColor 2px 4px)';

export interface HookSidebarItem {
  label: string;
  href: string;
  icon?: React.ReactNode;
}

/** Props every link must spread (events, classes, aria-current, the measuring hook). */
export interface HookSidebarLinkProps {
  'data-hook-sidebar-item': true;
  className: string;
  'aria-current': 'page' | undefined;
  'data-active': boolean;
  onMouseEnter: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onClick: (event: React.MouseEvent<HTMLElement>) => void;
  children: React.ReactNode;
}

export interface HookSidebarProps extends Omit<React.ComponentProps<'nav'>, 'children'> {
  items: readonly HookSidebarItem[];
  label: string;
  /** The current page's index, or -1 for none. */
  activeIndex: number;
  /** Renders one item with the app's router (e.g. react-router `<Link to>`). */
  renderLink: (item: HookSidebarItem, props: HookSidebarLinkProps) => React.ReactNode;
  onNavigate?: ((index: number) => void) | undefined;
  dashed?: boolean;
}

function Rail({
  from = 0,
  y,
  visible,
  dashed,
  className,
}: {
  from?: number;
  y: number | null;
  visible: boolean;
  dashed: boolean;
  className?: string;
}) {
  const reduced = Boolean(useReducedMotion());
  const travel = reduced
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.7 };
  return (
    <motion.span
      aria-hidden
      initial={false}
      animate={{ opacity: visible && y !== null ? 1 : 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.2 }}
      className={cn('pointer-events-none absolute inset-0', className)}
    >
      <motion.span
        initial={false}
        animate={{ top: from, height: Math.max(0, (y ?? 0) - CORNER - from) }}
        transition={travel}
        style={dashed ? { backgroundImage: DASH } : { backgroundColor: 'currentColor' }}
        className="absolute left-0.5 w-px"
      />
      <motion.svg
        initial={false}
        animate={{ top: (y ?? 0) - CORNER }}
        transition={travel}
        width="12"
        height="7"
        viewBox="0 0 12 7"
        fill="none"
        className="absolute left-0.5"
      >
        <path
          d="M0.5 0a6 6 0 0 0 6 6H12"
          stroke="currentColor"
          strokeDasharray={dashed ? '2 2' : undefined}
        />
      </motion.svg>
    </motion.span>
  );
}

export function HookSidebar({
  items,
  label,
  activeIndex,
  renderLink,
  onNavigate,
  dashed = false,
  className,
  ...props
}: HookSidebarProps) {
  const listRef = React.useRef<HTMLDivElement>(null);
  const [centers, setCenters] = React.useState<number[]>([]);
  const [hoverIndex, setHoverIndex] = React.useState<number | null>(null);
  const [pointerInside, setPointerInside] = React.useState(false);
  const [focusInside, setFocusInside] = React.useState(false);

  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    // Rows are found by their data attribute: links stay plain props, no refs during render.
    const measure = () => {
      const rows = list.querySelectorAll<HTMLElement>('[data-hook-sidebar-item]');
      setCenters(Array.from(rows, (row) => row.offsetTop + row.offsetHeight / 2));
    };
    measure();
    const frame = requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(list);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [items.length]);

  const activeY = activeIndex < 0 ? null : (centers[activeIndex] ?? null);
  const hoverY = hoverIndex === null ? null : (centers[hoverIndex] ?? null);
  const hoverFrom =
    activeY !== null && hoverY !== null && hoverY <= activeY
      ? Math.max(0, hoverY - CORNER)
      : (activeY ?? 0);

  return (
    <nav aria-label={label} className={cn('flex flex-col', className)} {...props}>
      <div
        ref={listRef}
        onMouseLeave={() => {
          setPointerInside(false);
        }}
        className="relative flex flex-col gap-0.5"
      >
        <Rail
          from={hoverFrom}
          y={hoverY}
          visible={(pointerInside || focusInside) && hoverIndex !== activeIndex}
          dashed
          className="text-border"
        />
        <Rail y={activeY} visible={activeY !== null} dashed={dashed} className="text-primary" />
        {items.map((item, index) => {
          const isActive = index === activeIndex;
          return (
            <React.Fragment key={item.href}>
              {renderLink(item, {
                'data-hook-sidebar-item': true,
                'aria-current': isActive ? 'page' : undefined,
                'data-active': isActive,
                onMouseEnter: () => {
                  setHoverIndex(index);
                  setPointerInside(true);
                },
                onFocus: () => {
                  setHoverIndex(index);
                  setFocusInside(true);
                },
                onBlur: () => {
                  setFocusInside(false);
                },
                onClick: () => {
                  onNavigate?.(index);
                },
                className: cn(
                  'flex items-center gap-3 rounded-lg py-2 pl-5 pr-3 text-sm transition-colors duration-200 select-none motion-reduce:transition-none',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  '[&_svg]:size-4 [&_svg]:shrink-0',
                  isActive
                    ? 'font-semibold text-foreground [&_svg]:text-primary'
                    : 'text-muted-foreground hover:text-foreground',
                ),
                children: (
                  <>
                    {item.icon}
                    <span>{item.label}</span>
                  </>
                ),
              })}
            </React.Fragment>
          );
        })}
      </div>
    </nav>
  );
}
