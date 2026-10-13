# Runbook: email open/click tracking and body retention

Phase 10 M8. Tracking is optional and off by default. Email bodies are deleted after a set number
of days.

## How tracking works

- **Turning it on takes two steps.** First set `EMAIL_TRACKING_ENABLED=true` (with
  `EMAIL_TRACKING_SECRET`) on the **API and the worker**. Then the owner turns it on per kind of
  email under **Settings → Notifications → Open and click tracking** (booking emails, reminders,
  digests). Sign-in emails (verify/reset), delivery alerts and test sends are never tracked.
- **Each email is decided when it is queued.** `email_messages.tracking_enabled` records the
  choice. Changing the setting later does not change mail that is already queued.
- **What changes in a tracked email.**
  - The HTML gets a 1×1 pixel: `/api/v1/email/t/o/<token>.gif`.
  - Each `http(s)` link moves behind `/api/v1/email/t/c/<token>`.
  - The original URLs are stored in `email_links`, and the token only names (message, link
    number).
  - Links to our own web app and API are never rewritten: manage, cancel, reschedule, feedback,
    verify/reset and unsubscribe. They carry secrets and must work even when a scanner fetches
    them first. `mailto:` and `tel:` links stay as they are too.
  - The plain-text part is never changed.
- **Signing.** The rewrite happens before the mailer DKIM-signs the stored body, so signatures stay
  valid.
- **Timeline.** Opens and clicks appear in the message log as _Opened (approximate)_ and _Link
  clicked (approximate)_.
  - Hits from mail proxies (Gmail, Apple Mail Privacy Protection, Yahoo), from security scanners,
    and from anything within 2 s of sending show what they most likely were.
  - Repeat opens are counted at most once a minute.
- **The endpoints are public.** Each is rate limited at 300 requests per minute per IP and fails
  open. Both send `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and
  `X-Robots-Tag: noindex`.
  - The pixel always answers 200 with the same GIF.
  - A bad, expired (180 days) or unknown click token gets a 404 page and is never redirected.

## Rotating `EMAIL_TRACKING_SECRET`

1. Generate a key: `openssl rand -base64 48`.
2. On the API and the worker, set `EMAIL_TRACKING_SECRET_PREVIOUS=<old key>` and
   `EMAIL_TRACKING_SECRET=<new key>`. Deploy both. The worker signs only with the new key; the
   API accepts both.
3. After 180 days (the token lifetime), clear `EMAIL_TRACKING_SECRET_PREVIOUS` and deploy again.
   Links in older mail then show the 404 page.

If a key may have leaked, skip the waiting period. The only cost is that links in older tracked
mail stop working; the key protects nothing else.

## Turning tracking off

Set `EMAIL_TRACKING_ENABLED=false` on the worker: new mail is untracked from then on. Keep the API
key set until the old links have aged out, or they will show the 404 page.

## Body retention

- `EMAIL_BODY_RETENTION_DAYS` is set on the worker. The default is 30 and the range is 0–365.
- Every night at 03:30 UTC (scheduler `email:retention`), the job deletes the HTML and text bodies
  of settled messages older than that, in batches of 1 000. It handles at most 200 000 a night and
  continues the next night.
- Messages still `QUEUED`, `SENDING` or `DEFERRED` are never touched.
- Headers, metadata, `email_links` and the timeline are kept. `body_purged_at` is set, and the
  message log says the content is no longer kept.
- With `0`, every settled body goes on the next nightly run. Bodies still exist while mail is in
  flight, because the mailer sends from them.
- Each batch writes one log line (`email.retention.batch`), not one per message. A run ends with
  `email.retention.done`, or `email.retention.capped` if it stopped early.
- **Dry run on a copy of the database:**
  `SELECT count(*) FROM email_messages WHERE created_at < now() - interval '30 days' AND body_purged_at IS NULL AND status NOT IN ('QUEUED','SENDING','DEFERRED');`

### Resending a purged message

**Resend** in the message log refuses a message whose body was purged (409 `body_purged`), because
only the rendered body was stored, not its template data. To send it again, trigger the original
action instead, for example resend the booking confirmation from the booking.
