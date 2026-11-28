# File storage (avatars and backups)

Schedulr stores files in an S3-compatible bucket: Backblaze B2, Cloudflare R2 or AWS S3. Both
buckets stay **private**; nothing in them is public.

| What       | Bucket        | Written by                      | Read by                                    |
| ---------- | ------------- | ------------------------------- | ------------------------------------------ |
| Avatars    | media bucket  | the API                         | the API (`GET /api/v1/public/avatars/...`) |
| DB backups | backup bucket | the Backup workflow (1st, 15th) | you, when restoring                        |

## How avatars work

1. The browser sends the photo to `PUT /api/v1/me/avatar` (JPG, PNG or WebP, at most 5 MB,
   128 to 8000 px per side).
2. The API decodes it and re-encodes a 512×512 WebP that is cropped around the most interesting
   area and has no metadata (EXIF, GPS). Only that re-encoded file is stored, as
   `<STORAGE_AVATAR_PREFIX>/<user id>/<random uuid>.webp`.
3. The old avatar is deleted from the bucket. Removing the photo deletes it first and only then
   clears the profile.
4. Pages and emails link to `https://schedulr.piyushydv.com/api/v1/public/avatars/<user id>/<uuid>.webp`.
   The API reads the file from the bucket and serves it, cacheable for a year. Because the
   name changes with every upload, a cached copy never goes stale.

Without `STORAGE_*` settings (local development) avatars are kept in the API's memory and are
lost when it restarts. Production refuses to start without them.

## Backblaze B2 setup

1. **Buckets → Create a Bucket**: name it, for example, `schedulr-media`, and set it to **Private**.
   Create a second private bucket, `schedulr-backups`.
2. On each bucket choose **Lifecycle Settings**:
   - `schedulr-media`: **Keep only the last version of the file**. B2 keeps deleted files as
     hidden versions otherwise.
   - `schedulr-backups`: a custom rule with prefix `db/`, _days from uploading to hiding_ `60`,
     _days from hiding to deleting_ `1`.
3. The bucket page shows the **Endpoint**, for example `s3.us-west-004.backblazeb2.com`. The
   region is the part after `s3.`.
4. **Application Keys → Add a New Application Key**: allow access to `schedulr-media` only,
   with **Read and Write**. Create a second key for `schedulr-backups`.

| Setting                     | Value                                        |
| --------------------------- | -------------------------------------------- |
| `STORAGE_ENDPOINT`          | `https://s3.us-west-004.backblazeb2.com`     |
| `STORAGE_REGION`            | `us-west-004`                                |
| `STORAGE_BUCKET`            | `schedulr-media`                             |
| `STORAGE_ACCESS_KEY_ID`     | the key's `keyID`                            |
| `STORAGE_SECRET_ACCESS_KEY` | the key's `applicationKey` (shown only once) |

The backup settings (`/schedulr/backup/STORAGE_*` in Parameter Store) take the same shape, with the
backup bucket and its key.

## Cloudflare R2 setup

1. **R2 → Create bucket**: `schedulr-media` and `schedulr-backups`. Leave public access off.
2. On `schedulr-backups` → **Settings → Object lifecycle rules**: delete objects with prefix `db/`
   after 60 days (four twice-monthly backups).
3. **R2 → Manage API tokens → Create API token**: **Object Read & Write**, limited to the one
   bucket. Create one token per bucket.

| Setting                     | Value                                           |
| --------------------------- | ----------------------------------------------- |
| `STORAGE_ENDPOINT`          | `https://<account id>.r2.cloudflarestorage.com` |
| `STORAGE_REGION`            | `auto`                                          |
| `STORAGE_BUCKET`            | `schedulr-media`                                |
| `STORAGE_ACCESS_KEY_ID`     | the token's Access Key ID                       |
| `STORAGE_SECRET_ACCESS_KEY` | the token's Secret Access Key                   |

## Settings

| Setting                 | Default   | Notes                                                    |
| ----------------------- | --------- | -------------------------------------------------------- |
| `STORAGE_REGION`        | `auto`    | R2: `auto`; B2: the endpoint's region                    |
| `STORAGE_AVATAR_PREFIX` | `avatars` | Use a different one per environment (dev: `dev/avatars`) |

No CORS rules are needed: the browser never talks to the bucket.

## Troubleshooting

| Symptom                                            | Cause and fix                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Upload answers 503 "Could not save the photo"      | The bucket refused. Check the API log: `AccessDenied` = wrong key or bucket; `SignatureDoesNotMatch` = wrong secret or region |
| API refuses to start: `STORAGE_*` required         | Production needs all four of endpoint, bucket, key ID and secret                                                              |
| Avatar shows briefly, then is gone after a restart | No `STORAGE_*` settings, so the in-memory store was used                                                                      |
| Storage keeps growing (B2)                         | The media bucket keeps old versions; set **Keep only the last version of the file**                                           |
