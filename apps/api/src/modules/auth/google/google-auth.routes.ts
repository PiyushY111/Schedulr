import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';

import { apiSuccess } from '@scheduler/shared';
import type { ApiEnv } from '@scheduler/shared/env';

import type { Clock } from '../../../lib/clock';
import { isSecureCookieEnv, setSessionCookie } from '../../../lib/cookies';
import { UnauthorizedError } from '../../../lib/errors';
import { ipKey } from '../../../lib/ip';
import type { Csrf } from '../../../middleware/csrf';
import { rateLimit } from '../../../middleware/rate-limit';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requireAuth } from '../../../middleware/require-auth';
import { REAUTH_MAX_AGE_MS, requireRecentAuth } from '../../../middleware/require-recent-auth';
import { validate } from '../../../middleware/validate';
import { authRequestContext } from '../auth-http';
import type { AuthCookieEnv } from '../auth-http';
import type { UserViews } from '../auth.mapper';
import { setChallengeCookie } from '../two-factor/challenge-cookie';

import type { GoogleAuthService, GoogleCallbackResult } from './google-auth.service';
import { GOOGLE_INTENTS, OAUTH_STATE_TTL_SEC } from './oauth-state.store';

export const OAUTH_STATE_COOKIE = 'oauth_state';
/** `__Host-` needs Path=/, so the Secure variant uses `__Secure-` (still blocks cookie tossing). */
const stateCookieName = (secure: boolean) =>
  secure ? `__Secure-${OAUTH_STATE_COOKIE}` : OAUTH_STATE_COOKIE;
/** Only the Google routes ever see the state cookie. */
const STATE_COOKIE_PATH = '/api/v1/auth/google';

const startQuerySchema = z.object({
  intent: z.enum(GOOGLE_INTENTS),
  next: z.string().max(1024).optional(),
  tz: z.string().max(64).optional(),
  /** Phase 13: the co-host invite token (intent=invite only). */
  invite: z.string().max(128).optional(),
});

const optionalString = (value: unknown) => (typeof value === 'string' ? value : undefined);

type GoogleRouteEnv = AuthCookieEnv & Pick<ApiEnv, 'WEB_PUBLIC_URL' | 'GOOGLE_REDIRECT_URI'>;

export interface GoogleRouteDeps {
  google: GoogleAuthService;
  csrf: Csrf;
  env: GoogleRouteEnv;
  startLimiter: PolicyLimiter;
  views: UserViews;
  clock: Clock;
}

/** `/api/v1/auth/google/*`. The callback is a GET (CSRF exempt): the state + cookie protect it. */
export function googleAuthRoutes({
  google,
  csrf,
  env,
  startLimiter,
  views,
  clock,
}: GoogleRouteDeps): Router {
  const router = Router();
  const cookieName = stateCookieName(isSecureCookieEnv(env));
  const stateCookie = {
    httpOnly: true,
    secure: isSecureCookieEnv(env),
    sameSite: 'lax' as const,
    path: STATE_COOKIE_PATH,
  };
  const web = (path: string) => new URL(path, env.WEB_PUBLIC_URL).toString();

  function redirectAfter(res: Response, result: GoogleCallbackResult) {
    if (result.kind === 'failed') {
      const fromSettings = result.intent === 'link' || result.intent === 'reauth';
      const page = result.page ?? (fromSettings ? '/app/settings/security' : '/auth/login');
      res.redirect(303, web(`${page}?error=${result.error}`));
      return;
    }
    if (result.kind === 'two-factor') {
      setChallengeCookie(res, env, result.challengeToken);
      const page = new URL('/auth/2fa', env.WEB_PUBLIC_URL);
      page.searchParams.set('next', result.next);
      res.redirect(303, page.toString());
      return;
    }
    if (result.kind === 'signed-in') {
      setSessionCookie(res, env, result.session.token);
      csrf.issueToken(res, result.session.auth.sessionId);
    }
    res.redirect(303, web(result.next));
  }

  router.get(
    '/start',
    rateLimit(startLimiter, ipKey),
    validate({ query: startQuerySchema }),
    async (req, res) => {
      const { intent, next, tz, invite } = req.valid.query as z.infer<typeof startQuerySchema>;
      // Linking adds a way to sign in (Phase 8 M3). A navigation cannot show a JSON 403, so a
      // stale session goes back to the settings page, which offers to confirm identity first.
      const stale =
        req.auth !== undefined && clock.now() - req.auth.authenticatedAt > REAUTH_MAX_AGE_MS;
      if (intent === 'link' && stale) {
        res.redirect(303, web('/app/settings/security?error=reauth_required'));
        return;
      }
      const { url, state } = await google.start({
        intent,
        next,
        timeZone: tz,
        auth: req.auth,
        inviteToken: invite,
      });
      res.cookie(cookieName, state, { ...stateCookie, maxAge: OAUTH_STATE_TTL_SEC * 1000 });
      res.redirect(302, url.toString());
    },
  );

  router.get('/callback', async (req: Request, res) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const callbackUrl = new URL(env.GOOGLE_REDIRECT_URI ?? env.WEB_PUBLIC_URL);
    callbackUrl.search = new URL(req.originalUrl, callbackUrl).search;
    const query = req.query as Record<string, unknown>;

    let result: GoogleCallbackResult;
    try {
      result = await google.callback({
        callbackUrl,
        state: optionalString(query.state),
        cookieState: optionalString(cookies?.[cookieName]),
        providerError: optionalString(query.error),
        auth: req.auth,
        request: authRequestContext(req, env),
      });
    } catch (error) {
      // A browser navigation must land on a page, never on a JSON error envelope.
      req.log.error({ err: error }, 'Google callback failed');
      result = { kind: 'failed', error: 'oauth_failed', intent: undefined };
    }
    res.clearCookie(cookieName, stateCookie);
    redirectAfter(res, result);
  });

  // Co-hosts manage their own sign-in methods too (Phase 13), so any signed-in account.
  router.delete('/', requireAuth, requireRecentAuth({ clock }), async (req, res) => {
    if (req.auth === undefined) throw new UnauthorizedError();
    res.json(apiSuccess({ me: views.me(await google.unlink(req.auth)) }));
  });

  return router;
}
