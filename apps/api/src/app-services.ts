import type { AppDeps } from './app-deps';
import { isSecureCookieEnv } from './lib/cookies';
import { createCsrf, resolveCsrfSecret } from './middleware/csrf';
import type { Csrf } from './middleware/csrf';
import { createSessionCache } from './modules/sessions/session.cache';
import { createSessionRepository } from './modules/sessions/session.repository';
import { createSessionService } from './modules/sessions/session.service';
import type { SessionService } from './modules/sessions/session.service';

/** Request-independent services shared by middleware and feature routers. */
export interface AppServices {
  sessions: SessionService;
  csrf: Csrf;
}

export function buildServices(deps: AppDeps): AppServices {
  return {
    sessions: createSessionService({
      repository: createSessionRepository(deps.prisma),
      cache: createSessionCache(deps.redis),
      env: deps.env,
      logger: deps.logger,
    }),
    csrf: createCsrf({
      secret: resolveCsrfSecret(deps.env),
      secureCookie: isSecureCookieEnv(deps.env),
    }),
  };
}
