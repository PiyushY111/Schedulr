# 0009. Cloudinary for avatars instead of a local S3-compatible store

- Status: Superseded by [ADR-0014](0014-s3-compatible-storage.md)
- Date: 2026-09-29

## Context

Phase 2 adds profile avatars. The build plan's Phase 1 lists MinIO in `docker-compose.dev.yml`, and
Phase 2 specifies "avatar upload via presigned URL to S3-compatible storage, resized to WebP". That
implies running and securing an object store in every environment plus our own resize pipeline.
Avatars are the only user-uploaded files in scope for v1.

## Decision

We deviate from the build plan and use hosted Cloudinary for avatar storage, transformation, and
delivery.

- `infra/compose/docker-compose.dev.yml` runs only Postgres, Redis, and Mailpit. Its header states:
  "Avatars use Cloudinary (hosted), so there is no local object store." MinIO is not included.
- `.env.example` defines `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
  (empty; each developer fills them in their own `.env`), and
  `CLOUDINARY_AVATAR_FOLDER=scheduler/dev/avatars`.
- The Cloudinary variables are used from Phase 2; they are not yet part of the Zod env schema in
  `packages/shared`.

## Alternatives considered

- **MinIO in dev, S3-compatible storage in production** (the build plan): no third-party service and
  presigned uploads, but one more container, bucket setup, and CORS configuration, plus our own
  resize-to-WebP step.
- **Store avatars in PostgreSQL or on local disk**: simple, but bloats the database or breaks with
  multiple instances, and still needs resizing and caching.
- **Gravatar only**: no upload at all, but owners cannot choose their own image.

## Consequences

- A smaller dev stack and faster bootstrap; resizing, format conversion, and CDN delivery are handled
  by Cloudinary.
- A hosted third-party dependency in an otherwise self-hosted product, with its own account, quotas,
  and API secret to protect (server-side only, never `VITE_`-prefixed).
- Avatar upload cannot be exercised fully offline; tests must mock Cloudinary.
- The Phase 2 plan items that mention presigned S3 uploads and WebP resizing must follow this ADR.
