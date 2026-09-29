import type { Logger } from './logger';

/**
 * Work that runs after the response is sent (e.g. forgot-password, so its timing reveals nothing).
 * Failures are logged, never thrown. `idle()` lets tests and shutdown wait for in-flight work.
 */
export interface BackgroundTasks {
  run(label: string, task: () => Promise<unknown>): void;
  idle(): Promise<void>;
}

export function createBackgroundTasks(logger: Logger): BackgroundTasks {
  const inFlight = new Set<Promise<void>>();

  return {
    run(label, task) {
      const running = task().then(
        () => undefined,
        (error: unknown) => {
          logger.error({ err: error, task: label }, 'Background task failed');
        },
      );
      inFlight.add(running);
      void running.finally(() => inFlight.delete(running));
    },
    async idle() {
      while (inFlight.size > 0) await Promise.all([...inFlight]);
    },
  };
}
