// Keys provided by @scheduler/testing's globalSetup (see shared/testing/src/global-setup.ts).
import 'vitest';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}
