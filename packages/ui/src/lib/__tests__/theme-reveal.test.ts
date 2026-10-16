import { afterEach, describe, expect, it, vi } from 'vitest';

import { revealThemeChange, revealClipPaths } from '../theme-reveal.ts';

/** Test double for the View Transitions API (jsdom has none). */
const doc = document as unknown as { startViewTransition?: unknown };

afterEach(() => {
  delete doc.startViewTransition;
  vi.unstubAllGlobals();
});

describe('revealThemeChange (DevClub UI ThemeToggle circle reveal)', () => {
  it('applies at once where the View Transitions API is missing', () => {
    const apply = vi.fn();

    revealThemeChange(null, apply);

    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('applies at once when the person prefers reduced motion', () => {
    const startViewTransition = vi.fn();
    doc.startViewTransition = startViewTransition;
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const apply = vi.fn();

    revealThemeChange(null, apply);

    expect(apply).toHaveBeenCalledTimes(1);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('runs the change inside a view transition otherwise', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const apply = vi.fn();
    doc.startViewTransition = vi.fn((update: () => void) => {
      update();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });

    revealThemeChange(null, apply);

    expect(doc.startViewTransition).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

describe('revealClipPaths', () => {
  it('grows a circle from the origin to past the farthest corner', () => {
    const [from, to] = revealClipPaths({ x: 100, y: 50 }, { width: 400, height: 300 });

    expect(from).toBe('circle(0px at 100px 50px)');
    // Farthest corner (400, 300): hypot(300, 250) ≈ 390.5, padded by 12 %.
    expect(to).toBe('circle(438px at 100px 50px)');
  });
});
