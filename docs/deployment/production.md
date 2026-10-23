# Deploying to production

Schedulr runs at `https://schedulr.piyushydv.com` on one AWS EC2 instance in `us-east-2` (Ohio),
next to the Neon database. (It moved off Render on 2026-10-23, after Render suspended the free
service for compute use.) The instance runs the whole stack with Docker Compose; everything AWS
needs is one CloudFormation stack.

| Piece                | Where                                        | Notes                                                                                  |
| -------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------- |
| HTTPS + web + embeds | `caddy` container (`schedulr-web` image)     | Let's Encrypt certificates; serves both sites, forwards `/api/*` ([Caddyfile][caddy])  |
| API, worker, mailer  | three containers (`schedulr-app` image)      | One process each; `migrate` runs before them on every deploy ([compose file][compose]) |
| Redis                | `redis` container                            | Append-only file on the instance's disk                                                |
| Postgres             | Neon free (AWS us-east-2)                    | Unchanged                                                                              |
| Secrets              | SSM Parameter Store `/schedulr/production/*` | Written into `/opt/schedulr/.env` on each deploy ([deploy.sh][deploy])                 |
| Images               | ECR `schedulr-app`, `schedulr-web`           | Tagged with the commit; the last 15 are kept                                           |
| Email                | Resend HTTPS API (free tier)                 | Unchanged                                                                              |
| Files                | Backblaze B2 or Cloudflare R2                | Two private buckets: avatars, database backups ([runbook](../runbooks/storage.md))     |

[caddy]: ../../infra/aws/Caddyfile
[compose]: ../../infra/aws/docker-compose.yml
[deploy]: ../../infra/aws/deploy.sh

The instance has no SSH: only ports 80 and 443 are open. Deploys and shell access go through AWS
Systems Manager (SSM).

## Cost

On-demand prices in us-east-2: `t3.small` about $15 a month, the 30 GB disk about $2.40, the
public IPv4 address about $3.60, and ECR a few cents. That comes to roughly **$21 a month**, or
about $14 with `t3.micro` (1 GB, slower). New accounts' free-tier credits cover this for a while.
Set a budget alert (Billing → Budgets) so a surprise shows up early.

## 1. Accounts (once)

These are unchanged from the Render setup. Skip any you already have.

1. **Neon**: the **pooled** URL (`DATABASE_URL`) and the **direct** one (`MIGRATE_DATABASE_URL`,
   also `BACKUP_DATABASE_URL`). Note the Postgres major version for `PG_MAJOR` (step 5).
2. **Resend**: domain `piyushydv.com` verified, and an API key with sending access
   (`RESEND_API_KEY`).
3. **Google Cloud**: an OAuth client (Web) with both redirect URIs registered:
   - `https://schedulr.piyushydv.com/api/v1/auth/google/callback`
   - `https://schedulr.piyushydv.com/api/v1/integrations/google/callback`

   Consent screen **In production**, privacy URL `https://schedulr.piyushydv.com/privacy`. Other
   people need Google's OAuth verification; until then they see an "unverified app" warning and
   Google allows at most 100 users (ADR-0013).

4. **Cloudflare Turnstile**: a widget for `schedulr.piyushydv.com` and
   `embed.schedulr.piyushydv.com` → site and secret keys.
5. **Backblaze B2 or Cloudflare R2**: buckets `schedulr-media` and `schedulr-backups`, each with its
   own key ([storage runbook](../runbooks/storage.md)).
6. **AWS**: an account, and the AWS CLI v2 on your machine, signed in as an administrator
   (`aws configure` or `aws sso login`).

## 2. Create the stack

```bash
aws cloudformation deploy --region us-east-2 --stack-name schedulr \
  --template-file infra/aws/cloudformation.yml --capabilities CAPABILITY_NAMED_IAM
aws cloudformation describe-stacks --region us-east-2 --stack-name schedulr \
  --query 'Stacks[0].Outputs' --output table
```

This creates the instance, its Elastic IP, ECR, and the role GitHub deploys with
([template](../../infra/aws/cloudformation.yml)). If the account already has GitHub's identity
provider (`token.actions.githubusercontent.com` under IAM → Identity providers), add
`--parameter-overrides CreateGitHubOidcProvider=false`. To use `t3.micro`, add
`InstanceType=t3.micro`.

Note the outputs: `PublicIp`, `InstanceId` and `DeployRoleArn`.

## 3. Secrets

Each secret is one **SecureString** parameter named `/schedulr/production/<NAME>`:

| Name                                                                                                         | Value                                                                       |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `DATABASE_URL`, `MIGRATE_DATABASE_URL`                                                                       | Neon pooled and direct URLs                                                 |
| `ADMIN_EMAILS`                                                                                               | your address (that account can open the Email section and Bull Board)       |
| `CSRF_SECRET`, `SIGNING_SECRET`, `SNIPPET_SIGNING_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET`, `EMAIL_VERP_SECRET`   | **the values Render generated** (see below), or `openssl rand -hex 32` each |
| `TOKEN_ENCRYPTION_KEYS`                                                                                      | **the existing value**, `1:<base64 key>`; see below                         |
| `RESEND_API_KEY`                                                                                             | Resend API key                                                              |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                                                   | the OAuth client                                                            |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`                                                                 | the Turnstile widget                                                        |
| `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | the media bucket                                                            |

**Carry the old values over** from Render's dashboard (service → Environment), if it still opens,
or from your own copies. `TOKEN_ENCRYPTION_KEYS` must be the same key: without it, stored Google
tokens and DKIM keys can't be decrypted. The five generated secrets can be new ones, but then
sign-in sessions, unsubscribe links and signed links in emails already sent stop working.

To add one:

```bash
aws ssm put-parameter --region us-east-2 --type SecureString \
  --name /schedulr/production/RESEND_API_KEY --value 're_…'
```

Or load them all from `.env.production` (git-ignored; `NAME=value` lines, values unquoted). Only
the lines above its `# --- GitHub` heading go to AWS:

```bash
sed '/^# --- GitHub/q' .env.production | grep -E '^[A-Z0-9_]+=' | while IFS='=' read -r name value; do
  aws ssm put-parameter --region us-east-2 --type SecureString --overwrite \
    --name "/schedulr/production/${name}" --value "${value}" > /dev/null && echo "${name}"
done
```

Settings that are not secrets (URLs, `SIGNUP_MODE`, email sender, `TRUST_PROXY` …) are in
[`docker-compose.yml`](../../infra/aws/docker-compose.yml) and win over anything in Parameter
Store. Change one by editing that file; the next deploy applies it. To change a secret, update the
parameter and re-run the Deploy workflow. Values may not contain single quotes or line breaks.

## 4. DNS (wherever `piyushydv.com` is managed)

| Record | Name             | Value                                                  |
| ------ | ---------------- | ------------------------------------------------------ |
| A      | `schedulr`       | the stack's `PublicIp` (replaces the old Render CNAME) |
| A      | `embed.schedulr` | the same `PublicIp` (replaces the old Render CNAME)    |
| MX/TXT | as Resend shows  | unchanged                                              |
| TXT    | `_dmarc`         | unchanged                                              |

If the zone is on Cloudflare, set both A records to **DNS only** (grey cloud): Caddy gets its own
certificates and expects to be the only proxy. (To use Cloudflare's proxy instead, set SSL to
_Full (strict)_ and `TRUST_PROXY` to `2` in the compose file.)

Caddy requests the certificates on its first start, once both names resolve to the instance. Check
with `dig +short schedulr.piyushydv.com` before the first deploy.

## 5. GitHub settings

Repository → Settings → Environments → **production**:

| Variable              | Value                                                |
| --------------------- | ---------------------------------------------------- |
| `AWS_DEPLOY_ROLE_ARN` | the stack's `DeployRoleArn`                          |
| `AWS_INSTANCE_ID`     | the stack's `InstanceId`                             |
| `AWS_REGION`          | `us-east-2` (the default; set it only if it differs) |
| `VITE_OPERATOR_NAME`  | your name (shown on `/privacy` and `/terms`)         |
| `VITE_CONTACT_EMAIL`  | contact address (shown on `/privacy` and `/terms`)   |

Delete the old `RENDER_DEPLOY_HOOK_API`, `RENDER_DEPLOY_HOOK_WEB` and `RENDER_DEPLOY_HOOK_EMBED`
secrets. No AWS keys are stored in GitHub: the workflow signs in with GitHub's OIDC token, and the
role trusts only jobs in this repository's `production` environment.

Add these as **variables**, not secrets: the workflow reads `vars.*`, and with a secret the AWS
sign-in fails with "Could not load credentials from any providers".

The repository uses GitHub's immutable OIDC subjects (`repo:owner@ownerId/name@repoId:…`); the
stack's `GitHubRepositorySubject` parameter must match. If the sign-in fails with "Not authorized
to perform sts:AssumeRoleWithWebIdentity", compare it with
`gh api repos/PiyushY111/Schedulr/actions/oidc/customization/sub`.

The backup secrets (`BACKUP_*`) and the `PG_MAJOR` variable stay as they are.

## 6. First deploy

Actions → **Deploy** → **Run workflow** on `main`. It builds both images, pushes them to ECR, runs
[`deploy.sh`](../../infra/aws/deploy.sh) on the instance, and waits until
`https://schedulr.piyushydv.com/api/v1/meta` reports the commit. The first build takes several
minutes; later ones reuse the layer cache.

Then check the headers (see [embeds.md](embeds.md#one-time-setup-owner)) and sign in.

Once AWS serves the site, delete the Render services and the Render Key Value instance.

## Deploying

Push to `main`. When CI is green, `.github/workflows/deploy.yml` deploys that commit. On the
instance, Compose runs `migrate` (`prisma migrate deploy` with `MIGRATE_DATABASE_URL`) first and
replaces the api, worker, mailer and caddy containers only if it succeeds. A failing migration
leaves the old containers serving. Replacing the containers takes a few seconds of downtime.

## Rollback

Actions → **Deploy** → **Run workflow**, with `ref` set to the last good commit. It rebuilds that
commit (mostly from cache) and deploys it. A rollback does not undo migrations, so keep migrations
backward-compatible (add columns first, remove them in a later deploy).

## On the instance

Open a shell: EC2 console → the `schedulr` instance → **Connect** → **Session Manager**, or
`aws ssm start-session --region us-east-2 --target <InstanceId>` (needs the Session Manager plugin
locally). Then:

```bash
cd /opt/schedulr
sudo docker compose ps                      # what is running, health
sudo docker compose logs -f --tail 100 api  # or worker, mailer, caddy, redis, migrate
sudo docker compose restart worker
sudo docker compose exec mailer node dist/cli.js domain:check piyushydv.com
```

Logs are kept per container (5 × 10 MB). Monitoring: add a free
[UptimeRobot](https://uptimerobot.com) HTTP monitor on `https://schedulr.piyushydv.com/api/v1/meta`
every 5 minutes, with alerts to your email. The instance never sleeps, so this only watches.

## Restore

1. Download `db/scheduler-YYYYMMDD.dump.gz.enc` from the backup bucket. Copies from the last 30
   days are also attached to the **Backup** runs under Actions.
2. Decrypt and unpack:
   `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in scheduler-YYYYMMDD.dump.gz.enc -pass pass:'<passphrase>' | gunzip > scheduler.dump`
3. Restore into a **new** Neon branch or database first, never straight over production:
   `pg_restore --no-owner --no-privileges --dbname "<target direct URL>" scheduler.dump`
4. Check it (owner can sign in, bookings are there). Then update the `DATABASE_URL` and
   `MIGRATE_DATABASE_URL` parameters and re-run the Deploy workflow.
5. Neon's free plan also keeps a short point-in-time history: for a mistake made minutes ago,
   restoring a branch there is faster.

Do one practice restore before launch and note the time it took.

If the instance itself is lost, re-create it (update or re-create the stack) and run the Deploy
workflow: everything durable is in Neon, the buckets, ECR and Parameter Store. Redis starts empty;
the worker rebuilds reminders from Postgres on boot.

## Memory

`t3.small` has 2 GB plus 2 GB of swap. Heap caps (`NODE_OPTIONS` in the compose file): API 384 MB,
worker 256 MB, mailer 128 MB. Check use with `sudo docker stats --no-stream`. If it gets tight,
lower them or move to `t3.medium` (update the stack with `InstanceType=t3.medium`; the instance
restarts).

## Known limits of this setup

- One instance: a deploy or an instance restart means a short outage, and there is no failover.
- Resend's free tier sends 100 emails a day (3,000 a month), shared by every account (ADR-0013).
- Bounces aren't fed back automatically (no inbound SMTP); check Resend's _Emails_ log, and suppress
  addresses from the app's Email → Suppressions page if needed.
- Google push sync is off, so calendar changes arrive on the periodic sync (minutes, not
  seconds).
- A newer Amazon Linux image replaces the instance when the stack is updated (see the note at the
  top of the template).
- No staging environment; test locally and in CI.
