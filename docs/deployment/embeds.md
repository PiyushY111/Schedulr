# Embeds: the second static site

Phase 12 M4. Booking pages for embeds are served from their own site,
`embed.schedulr.piyushydv.com`, from the same build as the main site. Both are site blocks in
[`infra/aws/Caddyfile`](../../infra/aws/Caddyfile), served by the `caddy` container.

## Why a second site

Framing is the whole security boundary of embeds: only booking pages may be framed, never the
app, sign-in or settings. The main site never makes an exception by path, so a path-matching
mistake can never make the app framable. (This started on Render, whose static-site header rules
did not say which of two overlapping rules wins; the Caddy setup keeps the same split.)

| Site                                   | Serves                                                       | `frame-ancestors` | `X-Frame-Options` |
| -------------------------------------- | ------------------------------------------------------------ | ----------------- | ----------------- |
| main (`schedulr.piyushydv.com`)        | everything                                                   | `'none'`          | `DENY`            |
| embed (`embed.schedulr.piyushydv.com`) | `/embed/*` only; every other path redirects to the main site | `https:`          | —                 |

`packages/shared/src/security/__tests__/caddyfile.test.ts` checks both sites' headers and the
embed site's routes against `buildStaticWebCsp()`.

The Cloudflare Pages path (`apps/web/functions`, `edge/csp-middleware.ts`) decides the same by
path in code (`isFramablePath`), so it needs no second site.

## One-time setup (owner)

1. **Caddy:** nothing to do; the site block ships in the web image.
2. **DNS:** an A record for `embed.schedulr.piyushydv.com` → the instance's Elastic IP
   ([production.md](production.md#4-dns-wherever-piyushydvcom-is-managed)).
3. **Turnstile:** add `embed.schedulr.piyushydv.com` to the widget's hostnames (the booking form
   runs the bot check inside the frame). The API accepts those tokens because it has
   `EMBED_PUBLIC_URL=https://embed.schedulr.piyushydv.com` (in `infra/aws/docker-compose.yml`).
4. **Verify the headers** after the first deploy:

   ```bash
   curl -sI https://embed.schedulr.piyushydv.com/embed/<you>/<event> | grep -iE 'frame|content-security'
   # frame-ancestors https: … and no X-Frame-Options
   curl -sI https://schedulr.piyushydv.com/app | grep -iE 'frame|content-security'
   # frame-ancestors 'none' … and X-Frame-Options: DENY
   curl -sI https://embed.schedulr.piyushydv.com/app | grep -i location
   # a redirect to https://schedulr.piyushydv.com/app
   ```

5. **The embed script** is built into both sites at `/embed/embed.js` and `/embed/v1/embed.js`
   (`EMBED_APP_ORIGIN` = main site, `EMBED_FRAME_ORIGIN` = embed site). Host pages load it from the
   main site; see `docs/api/embed.md`.

## Share & embed preview (M5)

The owner app's Share & embed panel shows the embed page in an iframe. The main site may frame
only Turnstile and the embed site:

- **Caddy (production):** the main site's CSP lists `https://embed.schedulr.piyushydv.com` in
  `frame-src` (checked against `buildStaticWebCsp({ frameOrigins })`), and the web image's build
  gets `VITE_EMBED_ORIGIN=https://embed.schedulr.piyushydv.com` (`infra/docker/web.Dockerfile`).
- **Cloudflare Pages:** set `EMBED_ORIGIN` on the Pages project (edge CSP) and `VITE_EMBED_ORIGIN`
  for the build. Without them the preview frames the app's own origin, which works in development
  only.

## Cookies

The booking flow inside a frame uses no cookies (holds use a per-tab id in `sessionStorage`), so it
works where browsers block third-party cookies.
