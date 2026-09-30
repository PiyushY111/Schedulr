import * as React from 'react';

import { holdSessionSchema } from '@scheduler/shared';

const STORAGE_KEY = 'hold-session';
let memoryFallback: string | undefined;

/**
 * This tab's booking session (a random v4 UUID in sessionStorage): the API shows the tab its own
 * holds and hides everyone else's. Without storage the id lives for the page's lifetime.
 */
export function holdSessionId(): string {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (stored !== null && holdSessionSchema.safeParse(stored).success) return stored;
    const id = crypto.randomUUID();
    window.sessionStorage.setItem(STORAGE_KEY, id);
    return id;
  } catch {
    memoryFallback ??= crypto.randomUUID();
    return memoryFallback;
  }
}

export function useHoldSession(): string {
  const [id] = React.useState(holdSessionId);
  return id;
}
