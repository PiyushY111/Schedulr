# Deploying to production

Schedulr runs at `https://schedulr.piyushydv.com` on Render's free plans. Email goes through
Resend's HTTPS API, which works on the free plan (it blocks outbound SMTP ports). The whole setup is described in [`render.yaml`](../../render.yaml);
the values you fill in are listed in `.env.production` (git-ignored).

| Piece                 | Where                              | Notes                                                                                     |
| --------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| Web app               | Render static site `scheduler-web` | Never sleeps. Forwards `/api/*` to the API (same origin)                                  |
| API + worker + mailer | Render web service `scheduler-api` | One container, three processes ([`infra/render/start.mjs`](../../infra/render/start.mjs)) |
| Redis                 | Render Key Value `scheduler-redis` | Not persistent; reminders are rebuilt from Postgres on boot                               |
| Postgres              | Neon free                          | Render's free Postgres is deleted after 30 days                                           |
| Email                 | Resend HTTPS API (free tier)       | Render free blocks SMTP ports; HTTPS is allowed                                           |
| Files                 | Backblaze B2 or Cloudflare R2      | Two private buckets: avatars, database backups ([runbook](../runbooks/storage.md))        |

## 1. Accounts (once)

1. **Neon**: create a project in the region nearest the Render region. Copy two URLs: the
   **pooled** one (`DATABASE_URL`) and the **direct** one (`MIGRATE_DATABASE_URL`, also
   `BACKUP_DATABASE_URL`). Note the Postgres major version; it goes in `PG_MAJOR` (step 4).
2. **Resend**: add the domain `piyushydv.com` (mail comes from `schedulr@piyushydv.com`) under
   _Domains_ and add the DNS records it shows (step 3). Once it says _Verified_, create an API key
   with sending access (`RESEND_API_KEY`, starts with `re_`).
3. **Google Cloud**: create an OAuth client (Web). Register both redirect URIs:
   - `https://schedulr.piyushydv.com/api/v1/auth/google/callback`
   - `https://schedulr.piyushydv.com/api/v1/integrations/google/callback`

   Set the consent screen to **In production**, and put the privacy URL
   `https://schedulr.piyushydv.com/privacy` on it. Other people connecting their calendars
   need Google's OAuth verification. Until it's done they see an "unverified app" warning, and
   Google allows at most 100 users (see ADR-0013).

4. **Cloudflare Turnstile** (free): add a widget for `schedulr.piyushydv.com` → site and secret keys.
5. **Backblaze B2 or Cloudflare R2** (10 GB free): two private buckets, `schedulr-media` and
   `schedulr-backups`, each with its own read/write key. The
   [storage runbook](../runbooks/storage.md) lists the exact clicks, the lifecycle rules and which
   value goes into each `STORAGE_*` and `BACKUP_STORAGE_*` setting.
6. **Token key**: `openssl rand -base64 32`, then set `TOKEN_ENCRYPTION_KEYS=1:<that value>`. Keep
   a copy offline: without it, stored Google tokens and DKIM keys can't be decrypted.

## 2. Create the services

Render dashboard → **New → Blueprint** → this repo. Render reads `render.yaml`, creates the three
services, and asks for every `sync: false` value from step 1. It generates the other secrets
itself.

Set `ADMIN_EMAILS` to your own address. Once that account's email is verified, it can open the
Email section and Bull Board. `SIGNUP_MODE` is `open`; set it to `closed` to stop new
sign-ups.

For the static site, also set `VITE_OPERATOR_NAME` (your name) and `VITE_CONTACT_EMAIL` (shown on
`/privacy` and `/terms`).

## 3. DNS (wherever `piyushydv.com` is managed)

| Record | Name            | Value                                                                                      |
| ------ | --------------- | ------------------------------------------------------------------------------------------ |
| CNAME  | `schedulr`      | `scheduler-web.onrender.com` (Render shows the exact target under _Custom domains_)        |
| MX/TXT | as Resend shows | Resend's SPF (on its `send` subdomain) and DKIM (`resend._domainkey`) records              |
| TXT    | `_dmarc`        | `v=DMARC1; p=none; rua=mailto:<your address>` (move to `p=quarantine` after 2 clean weeks) |

Render issues the HTTPS certificate once the CNAME resolves.

## 4. GitHub settings

Repository → Settings → Environments → **production**. Add these secrets:

| Secret                                                                      | Value                                                      |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `RENDER_DEPLOY_HOOK_API`                                                    | `scheduler-api` → Settings → Deploy Hook                   |
| `RENDER_DEPLOY_HOOK_WEB`                                                    | `scheduler-web` → Settings → Deploy Hook                   |
| `RENDER_DEPLOY_HOOK_EMBED`                                                  | `scheduler-embed` → Settings → Deploy Hook (Phase 12)      |
| `BACKUP_DATABASE_URL`                                                       | Neon direct URL                                            |
| `BACKUP_PASSPHRASE`                                                         | a long random passphrase; keep it in your password manager |
| `BACKUP_STORAGE_ENDPOINT`, `BACKUP_STORAGE_REGION`, `BACKUP_STORAGE_BUCKET` | the backup bucket (same shape as `STORAGE_*`)              |
| `BACKUP_STORAGE_ACCESS_KEY_ID`, `BACKUP_STORAGE_SECRET_ACCESS_KEY`          | the backup bucket's own key                                |

Also add the repository variable `PG_MAJOR` = Neon's Postgres major version.

## 5. Keep it awake

Free web services sleep after 15 idle minutes, and reminders don't fire while asleep.
`.github/workflows/keep-awake.yml` pings `/health` every 10 minutes, but GitHub sometimes starts
scheduled runs late or skips them, so also add a free
[UptimeRobot](https://uptimerobot.com) HTTP monitor on
`https://scheduler-api-3a1p.onrender.com/ready` every 5 minutes, with alerts to your email. One
always-on service uses about 744 of the 750 free instance hours a month.

## Deploying

Push to `main`. When CI is green, `.github/workflows/deploy.yml` triggers both deploy hooks and
waits until `/api/v1/meta` reports the new commit. Migrations run at container start
(`start.mjs`); a failing migration stops the start, and Render keeps the previous version
serving.

## Rollback

Render dashboard → `scheduler-api` (and/or `scheduler-web`) → **Events** → **Rollback** on the
last good deploy. A rollback does not undo migrations, so keep migrations backward-compatible
(add columns first, remove them in a later deploy).

## Restore

1. Download `db/scheduler-YYYYMMDD.dump.gz.enc` from the backup bucket. Copies from the last 30
   days are also attached to the **Backup** runs under Actions.
2. Decrypt and unpack:
   `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in scheduler-YYYYMMDD.dump.gz.enc -pass pass:'<passphrase>' | gunzip > scheduler.dump`
3. Restore into a **new** Neon branch or database first, never straight over production:
   `pg_restore --no-owner --no-privileges --dbname "<target direct URL>" scheduler.dump`
4. Check it (owner can sign in, bookings are there). Then point `DATABASE_URL` and
   `MIGRATE_DATABASE_URL` at it and redeploy.
5. Neon's free plan also keeps a short point-in-time history: for a mistake made minutes ago,
   restoring a branch there is faster.

Do one practice restore before launch and note the time it took.

## Memory

The free instance has 512 MB. `start.mjs` caps the heaps: API 176 MB, worker 128 MB, mailer 96 MB.
If Render reports out-of-memory restarts, lower them with `API_HEAP_MB`, `WORKER_HEAP_MB` and
`MAILER_HEAP_MB`, or move to the Starter plan.

## Known limits of the free setup

- About 0.1 CPU: pages are slower than on a paid instance.
- Resend's free tier sends 100 emails a day (3,000 a month), shared by every account (ADR-0013).
- Bounces aren't fed back automatically (no inbound SMTP); check Resend's _Emails_ log, and suppress
  addresses from the app's Email → Suppressions page if needed.
- Google push sync is off, so calendar changes arrive on the periodic sync (minutes, not
  seconds).
- No staging environment; test locally and in CI.
