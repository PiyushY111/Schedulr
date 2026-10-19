# Embeds: the second static site

Phase 12 M4. Booking pages for embeds are served from their own Render static site,
`scheduler-embed` (`embed.schedulr.piyushydv.com`), built from the same code as `scheduler-web`.

## Why a second site

Framing is the whole security boundary of embeds: only booking pages may be framed, never the
app, sign-in or settings. Render's static-site header rules are set by path, and its docs do not say
which rule wins when two overlap — a community report saw the broad `/*` rule win over a more
specific one. So the main site never makes an exception by path:

| Site                                               | Serves                                                       | `frame-ancestors` | `X-Frame-Options` |
| -------------------------------------------------- | ------------------------------------------------------------ | ----------------- | ----------------- |
| `scheduler-web` (`schedulr.piyushydv.com`)         | everything                                                   | `'none'`          | `DENY`            |
| `scheduler-embed` (`embed.schedulr.piyushydv.com`) | `/embed/*` only; every other path redirects to the main site | `https:`          | —                 |

`packages/shared/src/security/__tests__/render-yaml.test.ts` checks both sites' headers and the
embed site's routes against `buildStaticWebCsp()`.

The Cloudflare Pages path (`apps/web/functions`, `edge/csp-middleware.ts`) decides the same by
path in code (`isFramablePath`), so it needs no second site.

## One-time setup (owner)

1. **Render:** sync the Blueprint (`render.yaml`) so `scheduler-embed` is created; it is a free
   static site. Set its custom domain `embed.schedulr.piyushydv.com`.
2. **DNS:** add the CNAME Render shows for `embed.schedulr.piyushydv.com`.
3. **Turnstile:** add `embed.schedulr.piyushydv.com` to the widget's hostnames (the booking form
   runs the bot check inside the frame). The API accepts those tokens because `scheduler-api` has
   `EMBED_PUBLIC_URL=https://embed.schedulr.piyushydv.com` (in `render.yaml`).
4. **GitHub:** copy `scheduler-embed`'s deploy hook into the `production` environment secret
   `RENDER_DEPLOY_HOOK_EMBED`; `deploy.yml` deploys the embed site with the others (it skips it,
   with a warning, while the secret is missing).
5. **Verify the headers** after the first deploy:

   ```bash
   curl -sI https://embed.schedulr.piyushydv.com/embed/<you>/<event> | grep -iE 'frame|content-security'
   # frame-ancestors https: … and no X-Frame-Options
   curl -sI https://schedulr.piyushydv.com/app | grep -iE 'frame|content-security'
   # frame-ancestors 'none' … and X-Frame-Options: DENY
   curl -sI https://embed.schedulr.piyushydv.com/app | grep -i location
   # a redirect to https://schedulr.piyushydv.com/app
   ```

6. **The embed script** is built into both sites at `/embed/embed.js` and `/embed/v1/embed.js`
   (`EMBED_APP_ORIGIN` = main site, `EMBED_FRAME_ORIGIN` = embed site). Host pages load it from the
   main site; see `docs/api/embed.md`.

## Share & embed preview (M5)

The owner app's Share & embed panel shows the embed page in an iframe. The main site may frame
only Turnstile and the embed site:

- **Render:** `scheduler-web`'s CSP lists `https://embed.schedulr.piyushydv.com` in `frame-src`
  (checked against `buildStaticWebCsp({ frameOrigins })`), and the build gets
  `VITE_EMBED_ORIGIN=https://embed.schedulr.piyushydv.com`.
- **Cloudflare Pages:** set `EMBED_ORIGIN` on the Pages project (edge CSP) and `VITE_EMBED_ORIGIN`
  for the build. Without them the preview frames the app's own origin, which works in development
  only.

## Cookies

The booking flow inside a frame uses no cookies (holds use a per-tab id in `sessionStorage`), so it
works where browsers block third-party cookies.
