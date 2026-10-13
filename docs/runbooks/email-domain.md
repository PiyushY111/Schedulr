# Runbook: setting up a sending domain

The app sends its own email (Phase 7): `server/mailer` signs every message with DKIM and delivers it
straight to each recipient's MX from one static IP. Receivers trust that mail only when DNS says
this IP and this key may send for the domain. This runbook takes a new domain from nothing to
`domain:check` all green, then proves delivery in real inboxes (verification log at the end).

Examples use `example.com`, mailer IP `203.0.113.10` and mailer host `mail.example.com`.

## 1. Prerequisites

- **A VPS with outbound port 25 open.** Many providers block it by default (AWS, GCP, Azure,
  DigitalOcean, Hetzner for new accounts). Open a support ticket to unblock it before anything else.
  Check with `nc -vz gmail-smtp-in.l.google.com 25` from the host.
- **A static IPv4.** Mail must leave over IPv4 only. The compose setup in
  [`infra/deploy/mailer`](../../infra/deploy/mailer/docker-compose.yml) does that already (Docker's
  default bridge has no IPv6). On a bare host, set `MAILER_BIND_ADDRESS` to the IPv4. If you ever
  send over IPv6, that address needs its own PTR and an `ip6:` entry in SPF.
- **Reverse DNS (PTR)** for the IP set to the mailer host name. This is done in the VPS provider's
  panel (not your DNS host). Request it early: some providers take a day.
- **A TLS certificate for `mail.<domain>`** (Let's Encrypt is fine) for the bounce listener's
  STARTTLS: `MAILER_TLS_CERT` / `MAILER_TLS_KEY` (PEM paths).
- **A clean IP.** Before the first send, look the IP up on
  [Spamhaus](https://check.spamhaus.org/) (ZEN) and [Barracuda](https://www.barracudacentral.org/lookups).
  If it is listed, ask the provider for another IP. Phase 10 automates this check.
- **Mailer env** (on the host, and wherever you run the CLI):

  | Variable                                                  | Value                                                                  |
  | --------------------------------------------------------- | ---------------------------------------------------------------------- |
  | `MAIL_DELIVERY_MODE`                                      | `direct`                                                               |
  | `MAILER_HELO_HOSTNAME`                                    | `mail.example.com` (must equal the PTR)                                |
  | `MAILER_PUBLIC_IP`                                        | `203.0.113.10` (what receivers see)                                    |
  | `MAILER_BIND_ADDRESS`                                     | empty in the container; the IPv4 on a bare host (see above)            |
  | `EMAIL_DEFAULT_DOMAIN`                                    | `example.com`                                                          |
  | `EMAIL_VERP_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET`           | `openssl rand -base64 48` each                                         |
  | `TOKEN_ENCRYPTION_KEYS`, `TOKEN_ENCRYPTION_ACTIVE_KEY_ID` | the **same keyring as the API and worker** (it encrypts the DKIM keys) |
  | `MAILER_INBOUND_PORT`                                     | `25` on a bare host (the compose file maps host 25 → container 2525)   |

  Deploying with compose: copy `infra/deploy/mailer/.env.mailer.example` to `.env.mailer`, fill it
  in, then `docker compose up -d --build` in that directory. Postgres and Redis stay where they
  are, reached over a private network or an SSH tunnel.

## 2. Add the domain and publish its records

The CLI runs wherever the mailer env and the database are reachable: from a checkout with
`pnpm --filter @scheduler/mailer cli <command>`, or inside the mailer container with
`docker compose exec mailer node dist/cli.js <command>`.

```bash
pnpm --filter @scheduler/mailer cli domain:add example.com
#   [--selector s2026a]            DKIM selector (default s<year>a)
#   [--return-path bounce.example.com]
#   [--ed25519]                    also make an Ed25519 key (sign with it when DKIM_ED25519_ENABLED=true)
#   [--default]                    mark as the default domain (automatic for EMAIL_DEFAULT_DOMAIN)
```

This generates an RSA-2048 key pair (plus Ed25519 with `--ed25519`), encrypts the private keys with
the token cipher (AAD `email-domain:{id}:dkim:{selector}`), stores the `email_domains` row, starts
the warm-up clock, and prints every record. Running it again for the same domain stops with an
error and creates no new key. To print the records again later:

```bash
pnpm --filter @scheduler/mailer cli domain:records example.com [--dmarc-rua dmarc@example.com] [--dmarc-policy none]
```

What to publish:

| Purpose                  | Name                            | Type | Value                                                                          |
| ------------------------ | ------------------------------- | ---- | ------------------------------------------------------------------------------ |
| Mailer host              | `mail.example.com`              | A    | `203.0.113.10`                                                                 |
| PTR (VPS provider panel) | `10.113.0.203.in-addr.arpa`     | PTR  | `mail.example.com`                                                             |
| SPF, From domain         | `example.com`                   | TXT  | `v=spf1 ip4:203.0.113.10 -all`                                                 |
| SPF, return path         | `bounce.example.com`            | TXT  | `v=spf1 ip4:203.0.113.10 -all`                                                 |
| Bounce MX                | `bounce.example.com`            | MX   | `10 mail.example.com`                                                          |
| DKIM                     | `s2026a._domainkey.example.com` | TXT  | `v=DKIM1; k=rsa; p=<key>`                                                      |
| DKIM (optional)          | `s2026e._domainkey.example.com` | TXT  | `v=DKIM1; k=ed25519; p=<key>`                                                  |
| DMARC                    | `_dmarc.example.com`            | TXT  | `v=DMARC1; p=none; rua=mailto:dmarc@bounce.example.com; adkim=s; aspf=r; fo=1` |
| TLS-RPT (Phase 10 M9)    | `_smtp._tls.example.com`        | TXT  | `v=TLSRPTv1; rua=mailto:tlsrpt@bounce.example.com`                             |
| MTA-STS (optional, §11)  | `_mta-sts.example.com`          | TXT  | `v=STSv1; id=<policy id>`                                                      |

Notes:

- **Cloudflare:** set the `mail` A record to **DNS only** (grey cloud). A proxied record points at
  Cloudflare's IPs, which do not accept SMTP. TXT and MX records are never proxied.
- **One SPF record per name.** If `example.com` already has `v=spf1 …` (e.g. for Google
  Workspace), add `ip4:203.0.113.10` to it instead of creating a second record. Two SPF records
  make SPF fail everywhere. Stay at or under 10 DNS lookups (`include:`, `a`, `mx`, `redirect=`).
- **SPF on the return path matters most.** Receivers check SPF against the envelope sender, which
  is the VERP address `b+…@bounce.example.com`, not the From address.
- **Long DKIM keys:** the CLI prints the TXT value as several quoted strings of at most 255
  characters. Most DNS panels accept the whole value pasted at once and split it themselves. In a
  zone file, paste the quoted strings as printed. Never add spaces inside the key.
- **`rua` mailbox (Phase 10 M9/M10):** DMARC aggregate and TLS-RPT reports go to `dmarc@` /
  `tlsrpt@` the bounce domain, whose MX is the mailer. The bounce listener accepts both. DMARC
  reports are parsed and shown under Email → Domain → DMARC (§13). TLS-RPT reports are only logged
  for now.
- **`adkim=s`:** strict DKIM alignment. Every message is signed with `d=` the From domain, so this
  costs nothing and stops look-alike subdomains from passing.

## 3. Wait for propagation, then check

TTLs are usually 5 minutes to 1 hour. PTR changes at the provider can take longer. Then:

```bash
pnpm --filter @scheduler/mailer cli domain:check example.com
```

```
spf              PASS  v=spf1 ip4:203.0.113.10 -all
spf-return-path  PASS  v=spf1 ip4:203.0.113.10 -all
dkim             PASS  s2026a._domainkey.example.com
dmarc            PASS  v=DMARC1; p=none; …
mx               PASS  mail.example.com
ptr              PASS  203.0.113.10 ⇄ mail.example.com
self-test        PASS  signed probe verified (s=s2026a)

Overall: PASS
```

| Row                      | Passes when                                                                                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spf`, `spf-return-path` | exactly one `v=spf1` record, evaluating to `pass` for the mailer IP (full RFC 7208 evaluation). `~all`, `?all` or no `all` is a warning; `+all` fails.   |
| `dkim` (`dkim-ed25519`)  | the TXT at the selector parses and its `p=` equals the stored public key                                                                                 |
| `dmarc`                  | `_dmarc` has `v=DMARC1` and a `p=` policy. `p=none` becomes a warning 30 days after warm-up start.                                                       |
| `mx`                     | an MX of the return-path domain resolves to the mailer IP                                                                                                |
| `ptr`                    | the PTR of the IP is `MAILER_HELO_HOSTNAME`, and that name's A record is the IP (forward-confirmed)                                                      |
| `spf` (M9 additions)     | fails on more than 10 DNS lookups (counted through nested `include:`/`redirect=`), an include loop, or an include without an SPF record                  |
| `dkim` (M9 additions)    | fails when an RSA key is published with another `k=`; warns on an RSA key under 2048 bits; quoted, split TXT strings are accepted                        |
| `dmarc` (M9 additions)   | warns without `rua=` or when `rua` leaves out `dmarc@<bounce domain>`; fails when an external `rua` domain lacks `<domain>._report._dmarc.<rua domain>`  |
| `mta-sts`                | `_mta-sts` TXT with `id=`, the policy fetched over strict HTTPS (no redirects, ≤ 64 KB), `mx:` covering every live MX, `max_age` ≥ 1 day. Missing → warn |
| `tls-rpt`                | `_smtp._tls` TXT `v=TLSRPTv1` with a `rua=`. Missing → warn                                                                                              |
| `dkim-rotation`          | only during a rotation: warn while the new key waits for DNS, pass on the run that activates it (§10)                                                    |
| `self-test`              | a probe message signed with the stored key verifies against live DNS                                                                                     |

Results are saved to `email_domains.checks` / `checked_at`. The exit code is `1` when any row
fails (warnings still exit `0`), so the command works as a deploy smoke test.

## 4. DMARC ramp-up

| When                     | Policy                                       | Before moving on                                                         |
| ------------------------ | -------------------------------------------- | ------------------------------------------------------------------------ |
| Day 0                    | `p=none`                                     | Reports show SPF and DKIM aligned `pass` for all mail from the mailer IP |
| After 2 clean weeks      | `p=quarantine` (optionally `pct=25` → `100`) | No legitimate source failing in reports                                  |
| After 2 more clean weeks | `p=reject`                                   | —                                                                        |

"Clean" means every source in the aggregate reports that sends as `example.com` is either the
mailer IP (pass) or something you know to be spoofing. Other legitimate senders (a helpdesk, Google
Workspace) need their own SPF include and DKIM before you go past `none`. Print the new record with
`domain:records example.com --dmarc-policy quarantine`.

## 5. Feedback loops and postmaster tools

Register once the domain sends real mail:

- **Google Postmaster Tools** (postmaster.google.com): add `example.com` and verify it with the TXT
  record it gives you. It shows domain/IP reputation, spam rate and authentication rates for Gmail.
  Keep the spam rate under 0.1% and never above 0.3%.
- **Microsoft SNDS** (sendersupport.olc.protection.outlook.com/snds): register the IP. Data shows
  after a few days of traffic.
- **Microsoft JMRP** (same portal): complaint reports to `fbl@bounce.example.com`.
- **Yahoo Complaint Feedback Loop** (senders.yahooinc.com): requires DKIM. Use
  `fbl@bounce.example.com` as the report address.

The bounce listener accepts `fbl@<return-path domain>` without VERP and processes only ARF reports
sent there. A complaint suppresses the recipient (`COMPLAINED` event, suppression reason
`COMPLAINT`).

## 6. Warm-up: what to expect

A new IP has no reputation. Since Phase 10 M10 the mailer caps sends **per provider group**
(Gmail, Outlook, Yahoo, Apple, others) per UTC day. Day 1 is the UTC day of `warmupStartedAt`
(set by `domain:add`). The default ramp:

| Day | 1   | 2   | 3–4 | 5–6 | 7–9 | 10–13 | 14–20 | 21–27 | 28+    |
| --- | --- | --- | --- | --- | --- | ----- | ----- | ----- | ------ |
| Cap | 50  | 100 | 200 | 400 | 800 | 1 500 | 3 000 | 6 000 | no cap |

- **Reserve for booking mail.** Booking mail (confirmations, reschedules, cancellations) may use
  the whole cap. Reminders, follow-ups and digests stop at 80 %, so they can't crowd booking mail
  out. Account mail, delivery alerts and test sends are never held back.
- **Deferral.** Mail over the cap waits until 00:05 UTC the next day (a `THROTTLED` event with
  reason `warmup_cap` or `warmup_reserve`), and is never dropped.
- **Stale reminders.** A reminder whose meeting has already started is cancelled (reason
  `reminder-stale`) instead of being sent late.
- **Where to see it.** Email → Domain → Warm-up shows day N, today's usage per provider against the
  cap, and the schedule. The schedule can be edited there (days increase, caps never go down) or
  through `PUT /api/v1/email/domains/:id/warmup`.
- Warm-up only applies in `MAIL_DELIVERY_MODE=direct` with `MAILER_WARMUP_ENABLED=true`. Per-provider rates per minute
  default to Google 20, Microsoft 10, Yahoo 10, others 30 (`MAILER_THROTTLE_JSON` overrides them).

Reading a message's timeline (`email_events`, newest last):

```sql
SELECT e.type, e.detail, e.created_at
FROM email_events e JOIN email_messages m ON m.id = e.message_id
WHERE m.to_email = 'sam@example.org'
ORDER BY e.created_at;
```

| Timeline                  | Meaning                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `QUEUED → SENDING → SENT` | accepted by the recipient's MX (not proof of inbox placement)       |
| `… DEFERRED …`            | 4xx: retried on the schedule, up to 72 h, then `FAILED`             |
| `… THROTTLED …`           | held back by the per-provider rate or the warm-up cap               |
| `… BOUNCED_SYNC`          | 5xx during the SMTP session. A 5.1.x status suppresses the address. |
| `SENT → BOUNCED_ASYNC`    | a DSN came back to the bounce listener later                        |
| `SENT → COMPLAINED`       | a feedback-loop report (spam button)                                |
| `SUPPRESSED`              | the address was suppressed before: no SMTP connection was made      |

Early Outlook mail landing in Junk is normal for a new IP. Keep volume low, ask test recipients
to mark "Not junk", and watch SNDS.

## 7. Troubleshooting

| Symptom                                                          | Likely cause                                                                                   | Fix                                                                                                              |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `dkim=fail (body hash did not verify)`                           | the message changed after signing (line endings, a relay rewriting headers or adding a footer) | signing is the last step and relay mode is for dev only. Check nothing sits between the mailer and the internet. |
| `dkim=fail` / `dkim=neutral (no key)`                            | wrong selector, key typo, or spaces inside `p=`                                                | `domain:check` (`dkim` row). Re-paste from `domain:records`.                                                     |
| `spf=softfail` or `spf=fail`                                     | the mailer IP is missing from the **return-path** domain's SPF                                 | add the TXT on `bounce.<domain>`                                                                                 |
| `dmarc=fail` while SPF and DKIM pass                             | alignment: DKIM `d=` or the return path is not under the From domain                           | send from the domain the key was made for (`EMAIL_DEFAULT_DOMAIN`)                                               |
| Outlook `550 5.7.1 … Service unavailable, Client host … blocked` | IP reputation at Microsoft                                                                     | SNDS status, then delist via sender support (form linked in the bounce text)                                     |
| Gmail `421-4.7.28`                                               | sending too fast for the current reputation                                                    | lower `MAILER_THROTTLE_JSON` google rate. Mail is retried automatically.                                         |
| Gmail `550-5.7.26`                                               | unauthenticated: SPF and DKIM both failed                                                      | `domain:check`                                                                                                   |
| `450 4.7.25 … reverse DNS`                                       | PTR missing or not matching the HELO name                                                      | PTR = `MAILER_HELO_HOSTNAME` (`ptr` row)                                                                         |
| Nothing leaves at all, connections time out                      | outbound port 25 blocked                                                                       | provider ticket (section 1)                                                                                      |

## 8. Emergency

**Stop sending now:** stop the mailer container (`docker compose stop mailer`). Mail keeps queuing
in `email_messages` (status `QUEUED`) and goes out when it starts again (a reminder that is
delivered late still goes out, so keep the stop short). To keep the mailer running but deliver
nothing (e.g. while investigating), set `MAIL_DELIVERY_MODE=relay` with `SMTP_RELAY_HOST` pointing
at a sink such as Mailpit.

**Rotate the DKIM key** (manual until Phase 10):

1. Stop the mailer.
2. Note the domain's `warmup_started_at`, then delete the row:
   `DELETE FROM email_domains WHERE domain = 'example.com';`
3. `domain:add example.com --selector s2026b` (a **new** selector).
4. Publish the new DKIM TXT. **Keep the old selector's TXT** for 7 days so mail already in transit
   still verifies.
5. `domain:check example.com`. If the IP was already warm, restore `warmup_started_at` to the old
   value (otherwise the warm-up caps start again).
6. Start the mailer.

If a key leaked, publish the old selector as revoked (`v=DKIM1; p=`) instead of keeping it.

**Rotating `TOKEN_ENCRYPTION_KEYS`** ([key-rotation.md](key-rotation.md)) also covers
`email_domains`: keep the old key id in the mailer's keyring until the domain row is re-added with
the new active key.

## 9. Deliverability verification (Phase 7 M9)

Do this once for the first domain, and again after any change to the mailer host or DNS.

1. Deploy the mailer in `direct` mode (section 1 env) with access to the database and Redis.
   `domain:check` must exit 0.
2. Queue the full template set to each test inbox. The running mailer delivers it.

   ```bash
   pnpm --filter @scheduler/mailer cli send-samples --to you@gmail.com
   pnpm --filter @scheduler/mailer cli send-samples --to you@outlook.com
   # optional: a Yahoo address and a Microsoft 365 business mailbox
   ```

   Each run sends all ten templates: confirmations (invitee with an invite, owner), rescheduled
   (same event, `SEQUENCE:1`), cancelled (`METHOD:CANCEL`, same UID), reminder (with one-click
   unsubscribe), and the account emails.

3. In each inbox, open "Show original" (Gmail) / "View message source" (Outlook) and record:
   - the folder (Inbox / Promotions / Updates / Spam / Junk)
   - `Authentication-Results`: `spf=pass`, `dkim=pass header.d=example.com`, `dmarc=pass`
   - TLS: the last `Received:` line says `with ESMTPS` (Gmail also shows "Security: Standard
     encryption (TLS)")
   - the invite renders as an event with Yes / No / Maybe, and the cancellation removes it
   - Gmail shows "Unsubscribe" next to the sender on the reminder
4. **Content score:** save a delivered sample's raw source as `raw.eml` and run
   `docker run --rm -i instantlinux/spamassassin spamassassin -t < raw.eml | tail -40`
   (or a local `spamassassin -t`). The score must be under 2.
5. **Synchronous hard bounce:** send to an address Gmail rejects at RCPT:

   ```bash
   pnpm --filter @scheduler/mailer cli send-samples --to definitely-not-a-user-$(uuidgen | tr A-Z a-z)@gmail.com
   ```

   Then measure the time from queueing to suppression:

   ```sql
   SELECT m.to_email, s.created_at - q.created_at AS queued_to_suppressed
   FROM email_messages m
   JOIN email_events q ON q.message_id = m.id AND q.type = 'QUEUED'
   JOIN suppressions s ON s.source_message_id = m.id
   WHERE m.to_email LIKE 'definitely-not-a-user-%'
   ORDER BY q.created_at DESC LIMIT 1;
   ```

   Target: under 60 s (expect seconds). The other samples of that run were queued before the
   bounce and bounce the same way. Then run `send-samples` to the same address again: every
   message must be `SUPPRESSED` at once, with no SMTP attempt (a `SUPPRESSED` event and no
   `SENDING`).

6. **Asynchronous hard bounce:** send to a domain whose server accepts the message and bounces
   it afterwards (e.g. a Postfix box you control with `local_recipient_maps =` empty, so unknown
   users are accepted and bounced later). The DSN arrives at the bounce listener (`BOUNCED_ASYNC`).
   Measure from the DSN's `Arrival-Date` to `suppressions.created_at`. Target: under 60 s.
7. **Booking flag:** make a real booking with the bounced address as the invitee. The owner's
   booking drawer shows the email problem (`emailIssue = BOUNCED`).
8. **Reply-To:** from Outlook, reply to an owner notification (should go to the invitee) and to an
   invitee confirmation (should go to the owner).

Pass criteria: Gmail and Outlook.com both `spf=pass dkim=pass dmarc=pass` and in the inbox (Gmail
Primary or Updates, Outlook Inbox not Junk); invites render and cancel; both bounce paths
suppress in under 60 s; a second send to a bounced address is `SUPPRESSED` without an SMTP
connection. Move anything that fails and cannot be fixed now to Phase 8 (hardening) or Phase 10
(email tooling).

### Verification log

Fill in one row per provider per run. Paste the raw `Authentication-Results` header below the table.

| Date | Provider                 | Folder | SPF | DKIM | DMARC | TLS | Invite | Unsubscribe | SpamAssassin | Notes |
| ---- | ------------------------ | ------ | --- | ---- | ----- | --- | ------ | ----------- | ------------ | ----- |
|      | Gmail                    |        |     |      |       |     |        |             |              |       |
|      | Outlook.com              |        |     |      |       |     |        | —           |              |       |
|      | Yahoo (optional)         |        |     |      |       |     |        |             |              |       |
|      | Microsoft 365 (optional) |        |     |      |       |     |        | —           |              |       |

| Date | Bounce test                  | Address | Queued → suppressed | Second send `SUPPRESSED`? | Booking flagged? |
| ---- | ---------------------------- | ------- | ------------------- | ------------------------- | ---------------- |
|      | Synchronous (RCPT 550 5.1.1) |         |                     |                           |                  |
|      | Asynchronous (DSN)           |         |                     |                           |                  |

`Authentication-Results` (raw):

```
(paste here)
```

## 10. DKIM rotation (Phase 10 M9)

Rotate yearly, or right away if a private key may have leaked. Nothing fails in between: the old
key stays published and valid for 7 days after the switch.

1. **Start:** `POST /api/v1/email/domains/:id/dkim/rotate` (Email → Domain → "Rotate DKIM key"; needs
   a recent sign-in). This generates an RSA-2048 key and gives it a selector `s<yyyymm>`. The key is
   stored encrypted as `PENDING_DNS`, and the response holds the TXT record to publish.
2. **Publish** that TXT **next to** the current one. Do not touch the old record.
3. **Verify:** the mailer re-checks daily at 05:00 UTC, or on "Re-check"
   (`POST …/checks`). The key activates only when **every** resolver in `DNS_CHECK_SERVERS`
   (default `1.1.1.1, 8.8.8.8`) serves exactly that key. Until then `dkim-rotation` shows
   `waiting for DNS: n of 2 resolvers serve it`.
4. **Activate** happens in one transaction: the old key goes `RETIRING` (retire after 7 days) and
   the new key goes `ACTIVE` and becomes the signing key. The mailer drops its cached keys at once.
   Mail queued earlier is signed at send time with whatever is active then.
5. **Retire:** after 7 days the old key goes `RETIRED` and its private key is wiped. Its TXT
   record can then be deleted.

To stop a rotation before it activates, `POST …/dkim/rotate/cancel` deletes the pending key, and
you can delete its TXT record. Only one rotation can wait at a time.

## 11. MTA-STS (Phase 10 M9)

MTA-STS makes other servers deliver **to** this domain over verified TLS only. It's optional
hardening. Missing setup is only a warning.

1. Find the domain's inbound MX hosts (`dig MX example.com`).
2. `POST /api/v1/email/domains/:id/mta-sts` with
   `{ "mode": "testing", "mx": ["aspmx.l.google.com", "*.aspmx.l.google.com"] }`. A wildcard covers
   exactly one label. The response holds the new `_mta-sts` TXT (`v=STSv1; id=<timestamp>`): publish
   it. Every policy change makes a new `id=`, and the TXT must be updated each time.
3. **Hosting:** point `mta-sts.example.com` at the API (Cloudflare: a proxied CNAME to the API host
   is fine, because this is HTTPS, not SMTP). Make sure the certificate covers
   `mta-sts.example.com`. The API serves `GET /.well-known/mta-sts.txt` for that host from the
   stored policy (max_age one week) and returns 404 for any other host.
4. Leave `mode: testing` for at least 14 days and read the TLS-RPT reports. Then switch to
   `enforce`, which is the same call with a new `id=`.

## 12. Blocklists (Phase 10 M9)

Every day at 05:30 UTC the mailer looks up `MAILER_PUBLIC_IP` on `zen.spamhaus.org`,
`b.barracudacentral.org`, `bl.spamcop.net` and `psbl.surriel.com`, and each domain on
`dbl.spamhaus.org` and `multi.surbl.org`. Results are stored as `blocklist:<zone>` rows:

| Row status | Meaning                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------- |
| pass       | NXDOMAIN: not listed                                                                        |
| fail       | listed (`127.0.0.x`); the detail names the list's reason and its delisting page             |
| warn       | unknown: the query was refused (`127.255.255.x`), timed out, or a resolver rewrote NXDOMAIN |

Spamhaus refuses queries from big public resolvers. Set `DNSBL_RESOLVER` to a resolver of your own
(for example the VPS provider's, or a local unbound), or set `SPAMHAUS_DQS_KEY` (free Data Query
Service account). Then queries go to `<key>.zen.dq.spamhaus.net`. A `fail` row raises the M7
`blocklist:<zone>` alert ([alerts.md](alerts.md#blocklist)). `unknown` never does.

## 13. DMARC aggregate reports (Phase 10 M10)

Receivers mail one report a day to `dmarc@<bounce domain>`. The mailer:

1. accepts the message (10 MB on the wire, the first 1 MB kept, which covers every real report);
2. finds the attachment (zip, gzip or xml) and decompresses it, refusing anything over 20 MB or
   compressed more than 100× (zip bombs) and zip entries with unsafe names;
3. parses the XML with DTDs refused (no entity expansion, no XXE) and stores the report once per
   (org, report id). A second copy is a no-op;
4. ignores reports about domains we do not send for.

Email → Domain → DMARC shows the last 30 days:

- pass rates (DKIM- and SPF-aligned) and the share of our own mail that passed;
- volume per source IP, with ours marked (`MAILER_PUBLIC_IP`) and unknown senders failing both
  checks flagged as likely spoofing;
- the reports received.

The M7 `dkim_failure` alert counts only rows from our own IP when the worker has
`MAILER_PUBLIC_IP`, so spoofers can't trigger it. Rejected reports appear in the mailer log as
`dmarc.rejected` with the reason.
