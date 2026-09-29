import { v2 as cloudinary } from 'cloudinary';

import { AVATAR_FORMATS, buildAvatarUrl } from '@scheduler/shared';

import { safeEqual } from '../tokens';

import type { MediaPort, MediaResource } from './media-port';

/** Must match the account setting (Settings → Security → Signature algorithm). */
const SIGNATURE_ALGORITHM = 'sha256';
/** Response signatures use Cloudinary's v1 string (no parameter encoding), as the SDK does. */
const RESPONSE_SIGNATURE_VERSION = 1;
const NOT_FOUND = 404;

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/**
 * The SDK's typings declare two parameters, but the implementation takes the algorithm and the
 * signature version too (lib/utils/index.js `api_sign_request`), so it is re-typed here.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- widens the SDK's too-narrow d.ts
const apiSignRequest = cloudinary.utils.api_sign_request as unknown as (
  params: Record<string, string | number | boolean>,
  apiSecret: string,
  algorithm?: 'sha1' | 'sha256',
  signatureVersion?: number,
) => string;

const httpCode = (error: unknown) => (error as { error?: { http_code?: number } }).error?.http_code;

/**
 * Cloudinary via the official SDK, server side only: the API secret signs requests and never
 * reaches the browser. Credentials are passed per call (no global `cloudinary.config`).
 */
export function createCloudinaryMedia({
  cloudName,
  apiKey,
  apiSecret,
}: CloudinaryCredentials): MediaPort {
  const credentials = { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret };
  const allowedFormats = AVATAR_FORMATS.join(',');

  return {
    signUpload({ publicId, timestamp }) {
      // Every parameter the browser sends (except file, api_key, cloud_name, resource_type).
      const signature = apiSignRequest(
        { timestamp, public_id: publicId, allowed_formats: allowedFormats, overwrite: false },
        apiSecret,
        SIGNATURE_ALGORITHM,
      );
      return {
        cloudName,
        apiKey,
        timestamp,
        signature,
        publicId,
        allowedFormats,
        overwrite: false,
        uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
      };
    },

    verifyUpload({ publicId, version, signature }) {
      const expected = apiSignRequest(
        { public_id: publicId, version },
        apiSecret,
        SIGNATURE_ALGORITHM,
        RESPONSE_SIGNATURE_VERSION,
      );
      return safeEqual(signature, expected);
    },

    async getResource(publicId): Promise<MediaResource | null> {
      try {
        const resource = (await cloudinary.api.resource(publicId, {
          ...credentials,
          resource_type: 'image',
        })) as MediaResource;
        const { format, bytes, width, height } = resource;
        return { format, bytes, width, height };
      } catch (error) {
        if (httpCode(error) === NOT_FOUND) return null;
        throw error;
      }
    },

    /** Resolves on `ok` or `not found` (already gone); any other result is a failure. */
    async destroy(publicId) {
      const { result } = (await cloudinary.uploader.destroy(publicId, {
        ...credentials,
        invalidate: true,
      })) as { result?: string };
      if (result !== 'ok' && result !== 'not found') {
        throw new Error(`Cloudinary destroy failed: ${result ?? 'no result'}`);
      }
    },

    deliveryUrl: (publicId, version) => buildAvatarUrl(cloudName, publicId, version),
  };
}
