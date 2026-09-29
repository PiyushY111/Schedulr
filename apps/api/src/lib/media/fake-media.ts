import { createHmac } from 'node:crypto';

import { safeEqual } from '../tokens';

import type { MediaPort, MediaResource } from './media-port';

const FAKE_SECRET = 'fake-media-secret';

export interface FakeMedia extends MediaPort {
  /** Simulates the browser's upload: stores the file and returns Cloudinary's receipt. */
  upload(
    publicId: string,
    resource: MediaResource,
  ): { publicId: string; version: number; signature: string };
  /** A correctly signed receipt for any version (e.g. to simulate an old upload). */
  receiptFor(
    publicId: string,
    version: number,
  ): { publicId: string; version: number; signature: string };
  readonly resources: ReadonlyMap<string, MediaResource>;
  readonly destroyed: readonly string[];
  /** The next destroy() rejects, like a storage outage. */
  failNextDestroy(): void;
}

/**
 * In-memory MediaPort for tests, and for development without Cloudinary credentials (uploads
 * cannot work there: nothing receives the browser's file).
 */
export function createFakeMedia(): FakeMedia {
  const resources = new Map<string, MediaResource>();
  const destroyed: string[] = [];
  let failDestroy = false;
  // Cloudinary versions are the upload's unix time.
  const nowSec = () => Math.floor(Date.now() / 1000);
  let lastVersion = 0;
  const sign = (value: string) => createHmac('sha256', FAKE_SECRET).update(value).digest('hex');

  return {
    resources,
    destroyed,
    signUpload: ({ publicId, timestamp }) => ({
      cloudName: 'fake',
      apiKey: 'fake-key',
      timestamp,
      signature: sign(`${publicId}:${String(timestamp)}`),
      publicId,
      allowedFormats: 'jpg,png,webp',
      overwrite: false,
      uploadUrl: 'https://fake.invalid/upload',
    }),
    verifyUpload: ({ publicId, version, signature }) =>
      safeEqual(signature, sign(`${publicId}@${String(version)}`)),
    getResource: (publicId) => Promise.resolve(resources.get(publicId) ?? null),
    failNextDestroy() {
      failDestroy = true;
    },
    destroy(publicId) {
      if (failDestroy) {
        failDestroy = false;
        return Promise.reject(new Error('fake media outage'));
      }
      destroyed.push(publicId);
      resources.delete(publicId);
      return Promise.resolve();
    },
    deliveryUrl: (publicId, version) =>
      `https://fake.invalid/avatars/v${String(version)}/${publicId}`,
    receiptFor: (publicId, version) => ({
      publicId,
      version,
      signature: sign(`${publicId}@${String(version)}`),
    }),
    upload(publicId, resource) {
      resources.set(publicId, resource);
      lastVersion = Math.max(nowSec(), lastVersion + 1); // unique even within one second
      return {
        publicId,
        version: lastVersion,
        signature: sign(`${publicId}@${String(lastVersion)}`),
      };
    },
  };
}
