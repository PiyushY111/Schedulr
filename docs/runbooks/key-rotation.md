# Runbook: rotating the token encryption key

OAuth tokens (Google calendar connections) are stored as AES-256-GCM ciphertexts in the form
`v{keyId}.{iv}.{ciphertext}.{tag}` (`@scheduler/shared/crypto`). Each token records the key id it was
encrypted with. Old keys keep working until every row has moved to the new one.

## When

- On a schedule (yearly), or right away if a key may have leaked.
- A leaked key also means rotating Google credentials: revoke the tokens in Google Cloud, then have
  the owner reconnect.

## Steps

1. Generate a key: `openssl rand -base64 32`.
2. Add it with a new id, keeping the old ones:
   `TOKEN_ENCRYPTION_KEYS=1:<old>,2:<new>` and `TOKEN_ENCRYPTION_ACTIVE_KEY_ID=2`.
   Set both on the **API, the worker and the mailer** (they share the keyring; the mailer
   decrypts the DKIM keys in `email_domains`, see [email-domain.md](email-domain.md) §8).
3. Deploy. New tokens are written with key 2. When a stored token is decrypted, the token manager
   sees `needsReencrypt()` and saves it again with key 2 (tokens refresh at least hourly, so
   active connections move within a day).
4. Confirm nothing uses the old key:
   `SELECT count(*) FROM calendar_connections WHERE encrypted_refresh_token LIKE 'v1.%';`
   (A command that re-encrypts every row at once is on the roadmap.)
5. When the count is 0, remove `1:<old>` from `TOKEN_ENCRYPTION_KEYS` and deploy again.

## Never

- Reuse an id for a different key: tokens with that id would fail to decrypt.
- Remove a key that rows still use: those connections would fail with `UnknownKeyError` and need
  reconnecting.
- Log a key or a token. Pino redacts token fields; the cipher's errors never include either.
