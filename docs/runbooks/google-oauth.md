# Google sign-in (OAuth client) setup

Google sign-in uses Google for **identity only**: the scopes are `openid email profile`, and no access tokens are stored.
Calendar scopes are requested separately, when the user connects a calendar (incremental authorization).

Google sign-in stays off until `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are both set.
`GET /api/v1/auth/setup-status` reports `googleEnabled`.

## 1. Create the OAuth client (Google Cloud console)

1. **Create a project.** Go to <https://console.cloud.google.com/> and choose **New project**, for example `scheduler-dev`.
2. **Configure the consent screen.** Open **APIs & Services → OAuth consent screen**.
   - User type: **External**.
   - App name, support email, developer email: yours.
   - Scopes: add only `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`.
   - Test users: add the Google account(s) you will sign in with. A _Testing_ app only admits listed users.
3. **Create the client.** Open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
   - Application type: **Web application**.
   - Authorised redirect URI (dev): `http://localhost:3100/api/v1/auth/google/callback`
   - Leave "Authorised JavaScript origins" empty. The browser never talks to Google directly; the API does the whole code exchange.
4. **Copy the client ID and client secret.**

## 2. Configure the API

In your `.env`, which is never committed:

```bash
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_REDIRECT_URI=http://localhost:3100/api/v1/auth/google/callback
```

The env schema enforces these rules:

- both credentials must be set, or neither;
- the redirect URI is required once Google is enabled;
- in production the redirect URI must use `https`.

`GOOGLE_REDIRECT_URI` must match the console entry exactly: scheme, host, port and path.

**Production:**

- register `https://<api-host>/api/v1/auth/google/callback`;
- publish the consent screen (or keep it in Testing for a single owner);
- keep the secret in the deployment's secret store.

## 3. How the flow works (for debugging)

| Step                                                                            | What happens                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/auth/google/start?intent=login\|signup\|link&next=/app/...&tz=...` | Creates `state`, `nonce` and a PKCE verifier.<br>Stores `oauth:<state>` in Redis for 10 min.<br>Sets the `oauth_state` cookie (HttpOnly, SameSite=Lax, `Path=/api/v1/auth/google`).<br>Returns a 302 to Google.                                                        |
| Google consent                                                                  | `prompt=select_account`, `access_type=online`                                                                                                                                                                                                                          |
| `GET /api/v1/auth/google/callback`                                              | Takes the state once (`GETDEL`) and checks it equals the cookie.<br>Exchanges the code with the verifier; openid-client checks `iss`, `aud`, `exp` and `nonce`.<br>Requires `email_verified`.<br>Then acts by intent and redirects (303) to `WEB_PUBLIC_URL` + `next`. |
| `DELETE /api/v1/auth/google`                                                    | Unlinks. The owner session and a CSRF token are required.<br>Refused with `PASSWORD_REQUIRED` if the owner has no password.                                                                                                                                            |

What each intent does (decision D4, never auto-linking by email):

- **signup:** only when no owner exists. It creates a Google-only owner with the email verified.
- **login:** only for the owner whose `googleSub` matches.
- **link:** only from the signed-in owner who started it.

Errors come back to the web app as `?error=<code>`:

- sign-in and signup errors go to `/auth/login`;
- link errors go to `/app/settings/security`.

The codes are: `oauth_state`, `oauth_denied`, `oauth_failed`, `email_unverified`, `owner_exists`, `google_not_linked` and `google_already_linked`. Provider messages are never forwarded; the API logs them at `warn` instead.

## 4. Troubleshooting

| Symptom                              | Likely cause                                                                                                                                                               |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google shows `redirect_uri_mismatch` | `GOOGLE_REDIRECT_URI` differs from the console entry (check port and trailing slash).                                                                                      |
| `?error=oauth_state`                 | Any of: the flow took over 10 minutes; the callback opened in another browser or profile; the state was reused (back button); or, for link, the owner signed out mid-flow. |
| `?error=google_not_linked`           | This Google account is not linked. Sign in with a password, then link it from Settings → Security.                                                                         |
| `?error=oauth_failed`                | The code exchange or ID token checks failed. See the API `warn` log "Google sign-in rejected".                                                                             |
| `404` on `/auth/google/start`        | Google is not configured (`googleEnabled: false`).                                                                                                                         |

Automated tests never call Google. `@scheduler/testing/oidc` runs a local fake OpenID provider, with discovery, JWKS and a token endpoint that enforces PKCE.
