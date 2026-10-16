import cookieParser from 'cookie-parser';
import express from 'express';
import type { Express } from 'express';
import { pinoHttp } from 'pino-http';

import type { AppDeps } from './app-deps';
import { buildServices } from './app-services';
import { BULL_BOARD_PATH, bullBoardRouter } from './lib/bull-board';
import { parseTrustedRanges, resolveClientIp } from './lib/rate-limit/client-ip';
import { redactPathTokens } from './lib/redact-path';
import { cors } from './middleware/cors';
import { errorHandler } from './middleware/error-handler';
import { notFound } from './middleware/not-found';
import { requestId } from './middleware/request-id';
import { requireAdmin } from './middleware/require-admin';
import { requireAuth } from './middleware/require-auth';
import { requireOwner } from './middleware/require-owner';
import { responseTime } from './middleware/response-time';
import { requireSameOrigin } from './middleware/same-origin';
import { bullBoardHeaders, securityHeaders } from './middleware/security-headers';
import { sessionMiddleware } from './middleware/session';
import { mtaStsPolicyRoutes } from './modules/email-domains/email-domains.routes';
import { createHealthRepository } from './modules/health/repository';
import { healthRoutes } from './modules/health/routes';
import { createHealthService } from './modules/health/service';
import { apiRoutes } from './routes';
import {
  GOOGLE_CALENDAR_WEBHOOK_PATH,
  googleCalendarWebhookRoutes,
} from './webhooks-in/google-calendar/routes';

const JSON_BODY_LIMIT = '100kb';

/**
 * Drops the query (string and parsed object), the route params (`:token`, `:editToken`) and path
 * tokens from request logs.
 */
function withoutQueryString<T extends { url?: string; query?: unknown; params?: unknown }>(
  req: T,
): T {
  const { query: _query, params: _params, ...rest } = req;
  return {
    ...rest,
    ...(req.url === undefined ? {} : { url: redactPathTokens(req.url.split('?')[0] ?? '') }),
  } as T;
}

export type { AppDeps } from './app-deps';

/** Builds the Express app without listening, so tests can drive it with Supertest. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.env.TRUST_PROXY);

  app.use(requestId());
  app.use(resolveClientIp(parseTrustedRanges(deps.env.TRUSTED_PROXY_CIDRS)));
  if (deps.env.NODE_ENV !== 'production') app.use(responseTime());
  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (req) => (req as express.Request).requestId,
      // Query strings can carry credentials (OAuth code/state); log paths only.
      serializers: { req: withoutQueryString },
    }),
  );
  app.use(securityHeaders());
  app.use(cors(deps.env.CORS_ORIGINS));
  const services = buildServices(deps);
  // Phase 9 M1: Google push notifications carry no body, cookies or CSRF token. Mounted before
  // the JSON parser, the session lookup and the CSRF check, which must never apply to them.
  app.use(GOOGLE_CALENDAR_WEBHOOK_PATH, googleCalendarWebhookRoutes(services.calendarWebhook));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(cookieParser());

  const health = createHealthService({
    repository: createHealthRepository(deps.prisma),
    redis: deps.redis,
    lifecycle: deps.lifecycle,
  });
  // Probes stay dependency-light: registered before the session lookup.
  app.use(healthRoutes(health));
  // Phase 10 M9: the MTA-STS policy for mta-sts.<domain> (no session, no CSRF, per-IP limit).
  app.use(mtaStsPolicyRoutes(services.emailDomains, services.rateLimits.mtaStsPolicyIp));

  app.use(sessionMiddleware(services.sessions, deps.env));
  app.use('/api/v1', apiRoutes(deps, services));
  // Bull Board's own UI cannot send X-CSRF-Token, so its unsafe requests get an Origin check.
  if (deps.env.BULL_BOARD_ENABLED) {
    app.use(
      BULL_BOARD_PATH,
      bullBoardHeaders(),
      requireAuth,
      requireOwner,
      requireAdmin,
      requireSameOrigin([
        deps.env.API_PUBLIC_URL,
        deps.env.WEB_PUBLIC_URL,
        ...deps.env.CORS_ORIGINS,
      ]),
      bullBoardRouter(deps.queues),
    );
  }

  app.use(notFound);
  app.use(errorHandler(deps.logger));
  return app;
}
