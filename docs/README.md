# Schedulr documentation

| Guide                                               | What it covers                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| [Product overview](product.md)                      | What Schedulr does, who it is for, what it deliberately doesn't do |
| [Getting started](getting-started.md)               | Run it locally, project commands, tests                            |
| [Architecture](architecture/overview.md)            | Apps and packages, request and job flow, data model, guarantees    |
| [Security](security.md)                             | Accounts, sessions, tenancy, tokens, abuse protection              |
| [Deploying to production](deployment/production.md) | AWS, database, email, storage, Google, DNS, backups                |
| [Launch checklist](deployment/launch-checklist.md)  | What to verify before and after going live                         |
| [Runbooks](runbooks/)                               | Day-to-day operations and incident steps                           |
| [Architecture decision records](adr/README.md)      | Why the big technical choices were made                            |
| [Roadmap](roadmap.md)                               | Features planned next                                              |

Reference material for the web app: [user flows](architecture/user-flows.md),
[screens](architecture/screens.md) and [design tokens](architecture/design-tokens.md). Phase 13:
[multi-host events](architecture/multi-host.md) and the [routing forms API](api/routing-forms.md).

## Runbooks

| Runbook                                          | Use it when                                                   |
| ------------------------------------------------ | ------------------------------------------------------------- |
| [Alerts](runbooks/alerts.md)                     | An email-delivery alert fires                                 |
| [Email domain](runbooks/email-domain.md)         | Setting up or checking a sending domain (SPF, DKIM, DMARC)    |
| [Email tracking](runbooks/email-tracking.md)     | Turning open/click tracking on or off                         |
| [Google OAuth](runbooks/google-oauth.md)         | Configuring Google sign-in                                    |
| [Google Calendar](runbooks/google-calendar.md)   | Calendar sync problems, reconnects, push sync                 |
| [Calendar invites](runbooks/ics-import-check.md) | Checking `.ics` files in Google, Outlook and Apple            |
| [Slot holds](runbooks/holds.md)                  | Times held by polls or shared snippets                        |
| [Web push](runbooks/web-push.md)                 | Browser notifications (VAPID keys)                            |
| [File storage](runbooks/storage.md)              | Avatars and backups in Backblaze B2 or Cloudflare R2          |
| [Key rotation](runbooks/key-rotation.md)         | Rotating the token encryption key                             |
| [Phase 13 release](runbooks/phase-13-release.md) | Deploying co-hosts, round robin, routing, recurring, waitlist |
