import { scan, Scheduler } from './api';

/** The loader stub a page may have queued commands on before this script arrived. */
interface Stub {
  (...args: unknown[]): void;
  q?: ArrayLike<unknown>[];
}

/**
 * The page's global is `Schedulr`, not the plan's `Scheduler`: browsers already define
 * `window.Scheduler` (the Prioritized Task Scheduling API), so `window.Scheduler || stub` would
 * keep the native class and every call would throw.
 */
interface EmbedGlobal {
  Schedulr?: Stub;
}

/**
 * Phase 12 M3 bootstrap: replace the stub with the real `Schedulr`, run the queued commands in
 * order, then set up `data-scheduler-*` elements once the document is parsed.
 */
function boot(target: EmbedGlobal = window as unknown as EmbedGlobal): void {
  const queued = target.Schedulr?.q ?? [];
  target.Schedulr = Scheduler;
  for (const args of queued) {
    const [name, ...rest] = Array.from(args);
    Scheduler(name, ...rest);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
}

boot();
