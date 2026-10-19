# v2 checklist (Phase 12)

Give each open item a date and evidence when you check it. The steps are in
[v2-release.md](../runbooks/v2-release.md). Items marked _(2026-10-19)_ were checked locally on
the `testing` branch.

## Built and tested

- [x] Playwright journeys (`pnpm e2e`, desktop + mobile, 17 passed) _(2026-10-19)_
  - `group-events.spec.ts`: two browsers join one session, seats left go 3 → 2, one cancels from
    the manage link, the owner's row goes 2 → 1 of 3, the freed seat is offered again
  - `approvals.spec.ts`: request → owner email in Mailpit → confirm page → approve → invitee gets
    the invite; decline with a note reaches the invitee; a spent link only says how it ended
  - `embed.spec.ts`: plain HTML page on `127.0.0.1` (another site than the app) books inline and
    hears `booking.completed`; popup opens and closes by keyboard and keeps focus; 360 px phone
- [x] Seat concurrency (20 parallel joins on a 5-seat slot) is in `pnpm test:races`, repeated 20×
- [x] Embed size budget enforced in CI (`pnpm --filter @scheduler/embed size`): 3.35 KB of 10 KB
- [x] Rate limits on `/public/approvals/:token` (per token 10 / 10 min, per IP 30 / 10 min) and on
      QR, share image and meta (60 / min per IP); `rate-limit-audit.test.ts` fails if a public
      route has none
- [x] Coverage of the new code — see the table below _(2026-10-19)_
- [x] Security pass over approval links, embed messages and framing — see below _(2026-10-19)_
- [ ] k6 smoke (`infra/load/group-seats.k6.js` + `oversold-seats.sql`) — k6 was not installed
      locally and there is no staging; run it against a local copy when convenient

### Coverage (statements / branches)

| Area                                         | Statements | Branches |
| -------------------------------------------- | ---------- | -------- |
| `apps/embed` (whole package)                 | 95.7 %     | 84.4 %   |
| `packages/scheduling` (incl. `applySeats`)   | 99.4 %     | 98.1 %   |
| `apps/web` `features/embed`                  | 100 %      | 93.1 %   |
| `apps/web` `features/share` (components/lib) | 86–98 %    | 90–94 %  |
| `apps/web` approvals (`request-decision`)    | 100 %      | 94 %     |
| `apps/web` approvals (`pending-list`)        | 88 %       | 80 %     |
| `apps/web` `routes/public/approval.tsx`      | 93 %       | 86 %     |
| `apps/api` (whole package, 1,749 tests)      | 92.3 %     | 80.9 %   |
| `apps/api` `modules/approvals`               | 94.2 %     | 79.4 %   |
| `apps/api` `modules/bookings/group`          | 89.2 %     | 80.0 %   |
| `apps/api` `modules/bookings/approval`       | 100 %      | 100 %    |
| `apps/api` `modules/share`                   | 92.4 %     | 68.3 %   |

Statements are over 80 % everywhere. Branch coverage is under 80 % in `modules/share`
(`share.service.ts`: 21 of 38 branches) and just under in `modules/approvals`
(`approvals.service.ts`: 45 of 56); worth more tests before Phase 13 builds on them.

### Security pass

No critical or high findings.

- **Approval links.** 32 random bytes, stored as SHA-256 only, expire with the request. `GET`
  never changes anything; `POST` needs the web app's `Origin` and spends both links of the
  request. Every decision (link, drawer, bulk, expiry job, sweep) is a conditional update on
  `status = 'PENDING'`, so racing decisions have exactly one winner (the app's paths also hold
  the host lock). Limited per token and per IP.
- **Embed messages.** The host page accepts a message only from the embed site's origin, only
  from a frame the script made, and only in the protocol's shape. The frame posts only to the
  validated `embed_host` (https, or http on localhost), so a forged one reaches nobody.
  `booking.completed` carries no name or email.
- **Framing.** Only `scheduler-embed` sends `frame-ancestors https:`; the main site sends
  `'none'` and `X-Frame-Options: DENY`, the API too. Checked by `render-yaml.test.ts` and the
  edge middleware tests; check the live headers with `curl -I` after the deploy.
- **Fixed in this pass:** the popup never visibly closed in a real browser (its `display:flex`
  overrode the `hidden` attribute; jsdom tests could not see it). Found by `embed.spec.ts`.
- **Fixed in this pass:** `docs/api/embed.md` told host pages to allow `frame-src` for the main
  site; the frames load from the embed site.
- **Open (low, accessibility):** when focus is inside the booking frame, Esc does not close the
  popup (the key goes to the frame's document). The close button and the backdrop still work.

## Release (owner)

- [ ] Local gate green: `pnpm lint typecheck depcruise format:check`, `pnpm test:races`, `pnpm e2e`
- [ ] Backup taken and restored into a scratch Neon branch (time: \_\_)
- [ ] Migration preflight returned 0
- [ ] `scheduler-embed` created, DNS and custom domain set, Turnstile hostname added
- [ ] Deployed; `/api/v1/meta` shows the commit
- [ ] Framing headers checked with `curl -I` on both sites
- [ ] `embed.js` served on both paths, under 10 KB gzipped, long cache on `/embed/v1/`
- [ ] Group event booked from two devices; seat count right; one cancelled from email
- [ ] Approval answered from a real Gmail inbox; invitee got the invite (and Meet link)
- [ ] Booked through the embed on a real external page (inline and popup)
- [ ] Social preview card shows the image (Pages only); QR scanned with a phone
- [ ] 24 h watch: no errors in logs, request emails delivered, no overdue PENDING requests
