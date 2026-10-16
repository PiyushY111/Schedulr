import { flushSync } from 'react-dom';

/**
 * The circle reveal of DevClub UI's ThemeToggle (`@devclubnst/ui`, MIT), as a helper: the new
 * theme spreads from the control that changed it. The theme state itself stays with the app's
 * provider (light, dark or system). Without the View Transitions API, or with reduced motion,
 * the change simply applies.
 */
const DURATION_MS = 450;
const OVERSHOOT = 1.12;

interface Point {
  x: number;
  y: number;
}

export function revealClipPaths(
  origin: Point,
  viewport: { width: number; height: number },
): [string, string] {
  const radius = Math.ceil(
    Math.hypot(
      Math.max(origin.x, viewport.width - origin.x),
      Math.max(origin.y, viewport.height - origin.y),
    ) * OVERSHOOT,
  );
  const at = `at ${String(Math.round(origin.x))}px ${String(Math.round(origin.y))}px`;
  return [`circle(0px ${at})`, `circle(${String(radius)}px ${at})`];
}

interface ViewTransitionLike {
  ready: Promise<unknown>;
}

/** The API where it exists; typed loosely so older DOM typings and test doubles both fit. */
interface DocumentWithTransitions {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
}

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function revealThemeChange(origin: HTMLElement | null, apply: () => void): void {
  const doc = document as unknown as DocumentWithTransitions;
  if (typeof doc.startViewTransition !== 'function' || prefersReducedMotion()) {
    apply();
    return;
  }
  const rect = origin?.getBoundingClientRect();
  const center = rect
    ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const clipPath = revealClipPaths(center, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition(() => {
      flushSync(apply);
    });
  } catch {
    apply();
    return;
  }
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath },
        {
          duration: DURATION_MS,
          easing: 'ease-in-out',
          fill: 'forwards',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => undefined);
}
