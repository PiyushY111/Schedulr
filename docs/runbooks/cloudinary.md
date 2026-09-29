# Cloudinary (avatars) setup

Avatars use a **signed direct upload** (decision D7, ADR 0009). The flow:

1. The API signs an upload to a path it chooses.
2. The browser posts the file straight to Cloudinary, so no file bytes pass through the API.
3. The API verifies Cloudinary's response signature.
4. It then checks the stored resource and saves only `avatarPublicId` + `avatarVersion`.

The avatar URL is derived on every read. The delivery transformation is `c_fill,g_face,w_512,h_512/f_webp,q_auto`, which also strips metadata.

Without credentials, development falls back to an in-memory **FakeMedia**. The API logs a warning, and avatar uploads cannot complete. Production refuses to start without credentials.

## 1. Account settings (Cloudinary console)

| Setting                     | Where                             | Value                                     | Why                                                                                                                                               |
| --------------------------- | --------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Signature algorithm**     | Settings → Security               | **SHA-256**                               | The API signs uploads and verifies responses with SHA-256 (`lib/media/cloudinary-media.ts`). With SHA-1 left on, every upload fails verification. |
| **Strict transformations**  | Settings → Security               | **On**                                    | Only allowed transformations can be generated. This stops anyone deriving arbitrary (expensive or unexpected) versions from our URLs.             |
| **Allowed transformation**  | Transformations → mark as allowed | `c_fill,g_face,w_512,h_512/f_webp,q_auto` | The single avatar delivery transformation. Open an avatar URL once and approve it.                                                                |
| **Unsigned upload presets** | Settings → Upload                 | **None**                                  | Every upload must carry the API's signature.                                                                                                      |
| **Restricted media types**  | Settings → Security               | Restrict everything the app doesn't use   | Defence in depth. The API also checks format, size and dimensions after upload.                                                                   |

Use separate folders per environment through `CLOUDINARY_AVATAR_FOLDER` (dev: `scheduler/dev/avatars`). Files land at `<folder>/<userId>/<uuid>`.

Also set **Settings → Upload → Maximum image file size** to 5 MB (or below). The upload signature can't cap the size, and the API only checks it after the file is stored.

**Known gap (follow-up):** uploads whose `complete` is never called, and avatars whose destroy fails during a replace, stay in Cloudinary unreferenced. A periodic sweeper will remove assets under the folder that no user references. It needs Cloudinary credentials in the worker, so it's tracked as a follow-up rather than built in M9.

## 2. Configure the API

In your `.env`, never committed:

```bash
CLOUDINARY_CLOUD_NAME=your-cloud
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=...            # server only: never sent to the browser
CLOUDINARY_AVATAR_FOLDER=scheduler/dev/avatars
```

Set all three credentials or none; the env schema enforces this, and production requires them.

## 3. Endpoints (owner only, CSRF on writes)

| Endpoint                           | What it does                                                                                                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/me/avatar/signature` | Returns `{ cloudName, apiKey, timestamp, signature, publicId, allowedFormats, overwrite, uploadUrl }`. The signed params are `allowed_formats=jpg,png,webp`, `overwrite=false`, `public_id` and `timestamp`. Limited to 10 per hour per user. |
| Browser → `uploadUrl`              | Multipart POST with `file` plus exactly those params, `api_key` and `signature`. Cloudinary answers with `public_id`, `version` and `signature`.                                                                                              |
| `POST /api/v1/me/avatar/complete`  | Takes `{ publicId, version, signature }` (from that response).                                                                                                                                                                                |
| `DELETE /api/v1/me/avatar`         | Destroys the avatar and clears it.                                                                                                                                                                                                            |

`complete` checks, in order:

1. The `publicId` sits under the caller's own folder, else 400.
2. The response signature is valid, else 400.
3. The upload is at most 10 minutes old (`version` is the upload time), else 400.
4. The resource is jpg/png/webp, at most 5 MB and at least 128×128. Otherwise the file is destroyed and the call returns 400 `UNSUPPORTED_MEDIA`.

On success the previous avatar is destroyed (best effort).

CSP (Phase 8, `phase-8/m00-security-headers.md`) allows `img-src https://res.cloudinary.com` and `connect-src https://api.cloudinary.com`.

## 4. Troubleshooting

| Symptom                                            | Likely cause                                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Upload returns `Invalid Signature` from Cloudinary | The account signature algorithm isn't SHA-256, or the browser sent a parameter that wasn't signed. |
| `complete` → 400 "Upload could not be verified"    | Same algorithm mismatch, or the browser changed `public_id`/`version`.                             |
| `complete` → 400 "Upload expired"                  | More than 10 minutes between the upload and `complete`. Upload again.                              |
| Avatar URL returns 401/400                         | Strict transformations are on but the avatar transformation isn't marked as allowed.               |
| Uploads never work in dev                          | No credentials, so FakeMedia is in use (see the API warning log).                                  |
