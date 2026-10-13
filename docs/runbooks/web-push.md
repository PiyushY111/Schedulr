# Runbook: browser notifications (Web Push, VAPID)

The owner gets a browser notification for a new, rescheduled or cancelled booking (Phase 10 M4).
The worker signs each push with a VAPID key pair (RFC 8292) and sends it to the browser vendor's
push service (FCM for Chrome/Edge, Mozilla autopush for Firefox, Apple for Safari). Each browser's
subscription is stored in `push_subscriptions` and is tied to the public key it was created with.

## 1. Keys

| Variable            | Read by     | Notes                                                                                                                   |
| ------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`  | API, worker | Served to browsers by `GET /api/v1/push/public-key` (not built into the web bundle, so a rotation needs no web rebuild) |
| `VAPID_PRIVATE_KEY` | worker      | Secret. Signs every push                                                                                                |
| `VAPID_SUBJECT`     | worker      | `mailto:` address or `https:` URL push services can use to reach you about abuse                                        |

Set all three or none. With none, push is off: the settings page says it isn't set up, and no
`push-send` jobs are queued. The keys in `.env.example` are **dev only**.

Generate a pair for each environment:

```bash
pnpm --filter @scheduler/worker exec web-push generate-vapid-keys
```

Set the public key on the API and the worker, and the private key and subject on the worker.
Then deploy both.

## 2. Checking it works

1. Settings → Notifications → **Enable browser notifications** (the browser asks for permission).
2. **Send test**. A notification should appear within a few seconds. Test sends are limited to 5
   per minute per owner.
3. Book yourself from another browser. A "New booking" notification should appear in under 5 s,
   and clicking it should open the booking.
4. Revoke the permission in the browser's site settings, then trigger another push. The push service
   answers 410, and the worker deletes the subscription (it disappears from **Devices**).

The service worker is `client/web/public/push-sw.js`, served with `Cache-Control: no-cache` and
registered with scope `/app/`. CSP must allow `worker-src 'self'` (already in the Phase 8 policy).

## 3. Rotating the VAPID keys

A subscription only accepts pushes signed by the key it was created with. **Rotating the pair
invalidates every subscription.** Rotate only when the private key may have leaked.

1. Generate a new pair (§1) and set it on the API and the worker.
2. Clear the old subscriptions in the same deploy window, because they can no longer receive
   pushes:
   ```sql
   DELETE FROM push_subscriptions;
   ```
3. Deploy the API and the worker.
4. Tell owners to open Settings → Notifications and turn browser notifications on again. A browser
   that still holds an old-key subscription shows as off until the owner re-enables it, because
   the server no longer lists it.

Without step 2, old rows fail with 4xx answers until the worker drops them (after 5 failures) or the
daily `push-cleanup` job removes them. That is harmless but noisy in the logs.

## 4. Housekeeping

- The worker updates `last_success_at` on every delivered push, deletes a subscription on 404/410,
  and deletes it after 5 non-retryable 4xx answers in a row. 429 and 5xx answers are retried after
  the push service's `Retry-After`.
- The `push-cleanup` scheduler (daily, `notifications` queue) deletes rows past `expires_at` or at
  5 failures.
- Every app load re-sends this browser's subscription if the server lacks it, and the service
  worker's `pushsubscriptionchange` makes open app tabs re-subscribe.

## Never

- Put `VAPID_PRIVATE_KEY` on the API or in the web build.
- Reuse the dev keys from `.env.example` outside local development.
