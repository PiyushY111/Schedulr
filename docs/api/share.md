# Sharing: QR codes, link previews and the Share & embed panel

Phase 12 M5. Public, unauthenticated, rate-limited (`public-share-ip`, 60 a minute per IP).

## Endpoints

| `GET /api/v1/public/…`             | Returns                                                                  | Cache                                                 |
| ---------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------- |
| `:username/:eventSlug/qr.svg`      | QR code of the booking link with `utm_source=qr` (error correction M)    | 1 day                                                 |
| `:username/:eventSlug/qr.png?size` | Same, PNG; `size` 128–1024 (default 512)                                 | 1 day                                                 |
| `:username/:eventSlug/og.png`      | 1200×630 preview card: title, host, durations, location type, group size | 1 year with `?v=<hash>` (immutable), otherwise 1 hour |
| `:username/og.png`                 | Profile card                                                             | as above                                              |
| `:username/:eventSlug/meta.json`   | `{ title, description, image, url, noindex }` in the usual envelope      | 10 minutes                                            |
| `:username/meta.json`              | Same, for the profile page                                               | 10 minutes                                            |

Unknown events give 404 for QR and images. `meta.json` never 404s: secret, inactive and unknown
events get generic meta (`Book a time`, no image) with `noindex: true`, so a title never leaks.
A secret event's `og.png` is the generic card too.

**Rendering:** satori (layout to SVG) + resvg (SVG to PNG), Manrope bundled from
`@fontsource/manrope` (no network at render). The card's inputs are hashed (SHA-256 with a template
version); the PNG is stored once as `og/<hash>.png` through the `MediaPort`, and `meta.json` links
it with `?v=<hash>`, so an edit to the event makes a new URL and nothing stale is served.
`satori` pins `fflate` 0.7.3 (GHSA-rgwj-5xj2-c3m3); `pnpm-workspace.yaml` overrides it to 0.7.5.

## Link previews (crawlers)

Crawlers do not run JavaScript, so the tags must be in the HTML itself.

- **Cloudflare Pages:** the edge middleware (`apps/web/edge/og-meta.ts`) fetches `meta.json` for
  `/:username` and `/:username/:eventSlug` (not reserved names) with a 5-second timeout and a
  10-minute edge cache, and appends `og:*`, `twitter:card`, a canonical link and, when flagged,
  `robots: noindex` to `<head>`. Any failure serves the page unchanged.
- **Caddy (AWS, production):** there is no edge code, so shared links show the site's default title and
  description only — no per-event card. Rich previews need the Pages path (or another proxy in
  front of the site).

## Share & embed panel (owner app)

From an event's row menu (**Share & embed**) or the editor header:

- **Link** — copy, with optional `utm_source`, `utm_medium`, `utm_campaign` (for the owner's own
  analytics; bookings do not store them yet).
- **QR code** — preview, download SVG or a 1024 px PNG.
- **Embed** — inline, popup or floating badge; theme, hide details, button or badge text, badge
  colour and position. The snippet uses the M3 script (`Schedulr`), escapes every value and
  includes only the options that differ from the defaults.
- **Preview** — the embed page on the embed site with the chosen theme and details setting (the
  popup and badge chrome are the script's, not shown here).

Copy results are announced through a polite live region.

Not built: a per-event list of allowed embedding domains. The embed site is a static site with
one fixed `frame-ancestors https:` header, so a per-event list could not be enforced there.
