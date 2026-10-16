# Launch checklist

Give each item a date and evidence (a link, screenshot or log line) when you check it. Hosting and
setup steps are in [production.md](production.md).

## Security

- [ ] Security headers checked on the live site (CSP enforced, HSTS, `nosniff`, frame denial)
- [ ] Rate limits answer 429 on a burst against `/api/v1/public/*`
- [ ] Bot protection (Turnstile) live on the booking form, with real keys
- [ ] Owner re-auth asked for on sensitive settings
- [ ] Secrets only in the host's environment settings, never in the repo
- [ ] `pnpm audit` has no high or critical findings
- [ ] No open critical or high items in [security.md](../security.md)

## Reliability

- [ ] Uptime monitor on `/api/v1/ready` every 5 minutes, alerting the owner (on Render free this ping also keeps the service awake)
- [ ] Worker heartbeat visible in logs
- [ ] Error logs carry request IDs, and link tokens are masked

## Data

- [ ] Nightly database backup runs and lands in the backup bucket; one restore tested into a scratch database
- [ ] An avatar upload works and the image loads on the public booking page
- [ ] Production database doesn't expire (Render's free Postgres is deleted after 30 days, so use another provider)

## Email

- [ ] SPF and DKIM pass at Gmail and Outlook; DMARC is aligned (header screenshots)
- [ ] Bounced addresses from Resend's log are added under Email → Suppressions
- [ ] Booking confirmation, reminder, reschedule and cancel emails arrive

## Google

- [ ] OAuth app set to "In production"; the owner connected their own calendar
- [ ] A test booking creates a Google event with a working Meet link

## Product

- [ ] Playwright suite green in CI
- [ ] `.ics` imports into Google, Outlook and Apple Calendar
- [ ] Times correct for an invitee in a second time zone
- [ ] Booking works from a phone on mobile data
- [ ] Snippet email renders in Gmail and Outlook

## Legal

- [ ] `VITE_OPERATOR_NAME` and `VITE_CONTACT_EMAIL` set; `/privacy` and `/terms` reviewed by the owner and live
- [ ] Privacy policy URL entered on the Google OAuth consent screen
- Not done: no privacy link in email footers. It would need the web URL passed to every template; add it if the policy requires it.

## Errors

- [ ] Unknown route shows the 404 page; a crash shows the error page with its request ID and "Try again"
- [ ] The host serves `50x.html` when the app or API is down

## Go-live

- [ ] DNS for `schedulr.piyushydv.com` points at the host; HTTPS works
- [ ] Booking link published; first booking made from a phone
- [ ] First real external booking received: confirmation and reminder emails, Google event with Meet link
