# Test-only TLS certificate for the stand-in push service

`push-and-message-log.spec.ts` runs an HTTPS server on `localhost` that plays the browser push
service. The worker trusts this self-signed certificate through `NODE_EXTRA_CA_CERTS` (set only for
the E2E worker in `playwright.config.ts`).

- Valid for `localhost` / `127.0.0.1` only, 10 years. It protects nothing: the key is public on
  purpose and must never be used anywhere else.
- Regenerate with:

  ```bash
  openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 3650 \
    -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
  ```
