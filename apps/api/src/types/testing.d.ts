// Keys provided by @scheduler/testing's globalSetup (see packages/testing/src/global-setup.ts).
import 'vitest';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}
