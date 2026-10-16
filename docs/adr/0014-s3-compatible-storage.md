# 0014. S3-compatible storage for avatars and backups

- Status: Accepted (supersedes [ADR-0009](0009-cloudinary-for-avatars.md))
- Date: 2026-10-17

## Context

Avatars were stored on Cloudinary. The browser uploaded straight to Cloudinary, and Cloudinary
resized the images when they were delivered. Database backups were kept only as GitHub workflow
artifacts. The operator wants one storage provider for every file, using Backblaze B2 or
Cloudflare R2. Both offer about 10 GB free and speak the S3 API.

Neither B2 nor R2 can transform images. R2 does not support presigned POST policies, so a direct
browser upload could not enforce a size limit or content type. Serving straight from a public
bucket would also put a second origin in the CSP and make every stored file public.

## Decision

- One `MediaPort` (`put`, `get`, `destroy`) with an adapter for any S3-compatible API
  (`@aws-sdk/client-s3`, path-style addressing, checksums only when required). The provider is
  chosen by `STORAGE_ENDPOINT` and `STORAGE_REGION` alone.
- Uploads go through the API (`PUT /me/avatar`, raw body, at most 5 MB). The API decodes the image
  with `sharp` and stores only its own re-encoding: 512×512 WebP, attention crop, no metadata.
- The bucket stays private. The API serves avatars at `/api/v1/public/avatars/:userId/:file`.
  The file names are random and never reused, so responses are `immutable` and cached for a year.
- Nightly backups also go to a separate private bucket with its own key. The bucket's lifecycle
  rule controls how long they are kept.

## Consequences

- Only bytes the server produced are ever served, so EXIF and GPS data, polyglot files and
  wrong content types never reach a viewer.
- Image bytes pass through the API: at most 5 MB per upload, rate-limited to 10 an hour per user.
  Reads are cheap because browsers cache each avatar for good.
- The CSP needs no third-party origin for images or uploads. On the static site, avatars are
  same-origin through the `/api` proxy.
- No face-aware crop: the crop centres on the busiest region of the image.
- Avatar ids stored by Cloudinary are not served any more (the mapper returns no URL for them),
  and removing one clears it without calling storage.
