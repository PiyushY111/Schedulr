import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';

import { apiClient } from '../lib/api-client.ts';

import { server } from './server.ts';

// Whole-app renders (lazy routes, loaders, jsdom) can exceed the 1 s default under parallel runs.
configure({ asyncUtilTimeout: 10_000 });

beforeAll(() => {
  // An unmocked request is a test bug: fail loudly instead of passing silently.
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  apiClient.resetCsrf();
});

afterAll(() => {
  server.close();
});

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// jsdom has no layout observers; Radix (Switch, Popover) measures with ResizeObserver.
if (!('ResizeObserver' in globalThis)) {
  // A class: Radix calls `new ResizeObserver(...)`.
  globalThis.ResizeObserver = class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  };
}

// jsdom has no layout: scrolling an option into view (the time zone picker) is a no-op here.
Element.prototype.scrollIntoView = () => undefined;

// jsdom has no pointer capture; Radix (Select, Slider) and the calendar's drag-to-extend call it.
Element.prototype.setPointerCapture = () => undefined;
Element.prototype.releasePointerCapture = () => undefined;
Element.prototype.hasPointerCapture = () => false;
