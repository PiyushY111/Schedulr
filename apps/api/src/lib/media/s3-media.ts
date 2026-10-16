import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

import type { MediaPort } from './media-port';

const NOT_FOUND = 404;
/** Stored keys are random and never rewritten, so a copy may be cached for good. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

export interface S3MediaSettings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * Any S3-compatible bucket: Backblaze B2, Cloudflare R2, AWS S3. Path-style addressing works on
 * all three; checksums only when required, because B2 and R2 reject the SDK's default extra ones.
 */
export function createS3Client(settings: S3MediaSettings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

const isNotFound = (error: unknown) =>
  error instanceof NoSuchKey ||
  (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === NOT_FOUND;

export function createS3Media(
  settings: S3MediaSettings,
  client: S3Client = createS3Client(settings),
): MediaPort {
  const Bucket = settings.bucket;

  return {
    async put(key, { body, contentType }) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: IMMUTABLE,
        }),
      );
    },

    async get(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (object.Body === undefined) return null;
        return {
          body: await object.Body.transformToByteArray(),
          contentType: object.ContentType ?? 'application/octet-stream',
        };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async destroy(key) {
      // S3 deletes are idempotent: a missing key is a success.
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}
