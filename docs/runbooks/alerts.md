# Runbook: email delivery alerts

The worker rolls up delivery numbers every 15 minutes (`maintenance:email-stats-rollup`) and then
checks the rules below (Phase 10 M7). An alert opens once per problem. The owner gets a browser push and an
email (ALERT mail, never held back by warm-up), and critical alerts show a banner on every page.
A problem is notified at most every 6 hours, but an escalation from warning to critical is notified
straight away. An alert resolves after two clean checks in a row (about 30 minutes).

Everything is visible under **Email → Overview** (numbers per UTC day and per provider, open
alerts) and **Email → Messages** (each email's timeline).

## bounce-rate

**Fires when** more than 5% of the emails accepted in the last 24 hours hard-bounced, with at least
20 sent.

1. Open **Email → Messages**, filter _Status: Bounced_, and read the bounce replies (`550 5.1.1
user unknown` means bad addresses; `5.7.x` means a policy rejection).
2. Bad addresses usually come from typos on the booking form or an imported list. They are
   suppressed automatically, so the rate falls as they age out of the 24-hour window.
3. Policy rejections (`5.7.1`, "message rejected") point at reputation. Check the
   [blocklist](#blocklist) and [DKIM](#dkim-failure) sections, and the domain checks
   (`pnpm --filter @scheduler/mailer cli domain:check <domain>`).

## complaint-rate

**Fires when** more than 0.1% of emails delivered in the last 7 days were reported as spam, with at
least 100 delivered.

1. Filter the log by _Status: Spam report_ and look for a common template or kind.
2. Reminders and digests are the usual cause. Check that their wording says why the person gets
   them, and that the unsubscribe link works.
3. Complained addresses are suppressed automatically. Only lift one if the person asked (Email →
   Suppressions asks for an extra confirmation).

## deferred-backlog

**Fires when** more than 50 emails are waiting for a retry, or the oldest has waited over 2 hours
(critical after 12 hours).

1. Filter by _Status: Retrying_ and read the latest replies. `421`/`451` from one provider means
   it is throttling you; the mailer backs off on its own.
2. Many providers at once usually means the mailer host cannot reach port 25, or DNS is failing.
   Check the mailer logs and `nc -vz gmail-smtp-in.l.google.com 25` from the host.
3. During warm-up (M10) deferrals to the next day are expected and do not count as failures.

## blocklist

**Fires when** the latest blocklist check (M9) finds the sending IP listed on a zone.

1. The row's detail in Email → Domain names the reason the list gave (e.g. `SBL (spam source)`,
   `PBL`) and links its delisting page. Open it for the IP or domain and read the full reason. A
   `warn` row means the query was refused or failed, which is not a listing (see
   [email-domain.md §12](email-domain.md#12-blocklists-phase-10-m9)).
2. Fix the cause first (an open relay, a compromised account, a burst of bounces), then request
   delisting on the zone's site.
3. The alert resolves on the first two clean checks after delisting.

## dkim-failure

**Fires when** more than 2% of messages in the last 3 days of DMARC reports (M10) failed DKIM, or
the live DKIM self-check finds the published key does not match the signing key.

1. Run `pnpm --filter @scheduler/mailer cli domain:check <domain>` and compare the `dkim` and `self-test`
   lines with the DNS record (see [email-domain.md](email-domain.md)).
2. After a key rotation, the old selector must stay published until mail signed with it has been
   delivered (M9 handles this; check the selector in the failing reports).

## dns-misconfigured

**Fires when** the last domain check found a required record failing (SPF, the return-path SPF,
DMARC, MX or PTR). It is a warning, because mail usually still flows.

1. Run `pnpm --filter @scheduler/mailer cli domain:check <domain>` for the exact record and the expected value.
2. Fix it at the DNS host, wait for the TTL, and check again.

## Housekeeping

- Numbers are per **UTC** day. "Send test" mail is left out of the numbers.
- Alerts and their history live in `email_alerts`; resolved alerts stay for reference.
- To silence a noisy rule while you fix its cause, do not edit the database: the cooldown already
  limits notices to one every 6 hours per problem.
