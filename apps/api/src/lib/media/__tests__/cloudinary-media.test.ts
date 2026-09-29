import { createHash } from 'node:crypto';

import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createCloudinaryMedia } from '../cloudinary-media';

const credentials = { cloudName: 'demo', apiKey: '1234567890', apiSecret: 'test-secret' };
const media = createCloudinaryMedia(credentials);
const PUBLIC_ID = 'scheduler/avatars/u1/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f';

const destroyed: string[] = [];
const server = setupServer(
  http.get('https://api.cloudinary.com/v1_1/demo/resources/image/upload/*', ({ request }) => {
    const publicId = decodeURIComponent(new URL(request.url).pathname.split('/upload/')[1] ?? '');
    if (publicId.endsWith('missing')) {
      return HttpResponse.json({ error: { message: 'Resource not found' } }, { status: 404 });
    }
    return HttpResponse.json({
      public_id: publicId,
      format: 'png',
      bytes: 2048,
      width: 400,
      height: 300,
    });
  }),
  http.post('https://api.cloudinary.com/v1_1/demo/image/destroy', async ({ request }) => {
    destroyed.push(await request.text()); // the SDK's body encoding is its own business
    return HttpResponse.json({ result: 'ok' });
  }),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  destroyed.length = 0;
});
afterAll(() => {
  server.close();
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('signUpload', () => {
  it('signs every sent parameter, sorted, with SHA-256 and the secret, never exposing it', () => {
    // Act
    const signed = media.signUpload({ publicId: PUBLIC_ID, timestamp: 1_719_000_000 });

    // Assert: fixture built by hand from Cloudinary's documented rule
    const toSign = `allowed_formats=jpg,png,webp&overwrite=false&public_id=${PUBLIC_ID}&timestamp=1719000000`;
    expect(signed.signature).toBe(sha256(`${toSign}test-secret`));
    expect(signed).toMatchObject({
      cloudName: 'demo',
      apiKey: '1234567890',
      timestamp: 1_719_000_000,
      publicId: PUBLIC_ID,
      allowedFormats: 'jpg,png,webp',
      overwrite: false,
      uploadUrl: 'https://api.cloudinary.com/v1_1/demo/image/upload',
    });
    expect(JSON.stringify(signed)).not.toContain('test-secret');
  });
});

describe('verifyUpload', () => {
  const responseSignature = (publicId: string, version: number) =>
    sha256(`public_id=${publicId}&version=${String(version)}test-secret`);

  it('accepts the signature Cloudinary returns for the stored upload', () => {
    expect(
      media.verifyUpload({
        publicId: PUBLIC_ID,
        version: 42,
        signature: responseSignature(PUBLIC_ID, 42),
      }),
    ).toBe(true);
  });

  it.each([
    ['a forged signature', { publicId: PUBLIC_ID, version: 42, signature: 'f'.repeat(64) }],
    [
      'another version',
      { publicId: PUBLIC_ID, version: 43, signature: responseSignature(PUBLIC_ID, 42) },
    ],
    [
      'another public id',
      { publicId: `${PUBLIC_ID}x`, version: 42, signature: responseSignature(PUBLIC_ID, 42) },
    ],
  ])('rejects %s', (_label, upload) => {
    expect(media.verifyUpload(upload)).toBe(false);
  });
});

describe('Admin API calls', () => {
  it('reads resource details', async () => {
    expect(await media.getResource(PUBLIC_ID)).toEqual({
      format: 'png',
      bytes: 2048,
      width: 400,
      height: 300,
    });
  });

  it('returns null for a resource Cloudinary does not have', async () => {
    expect(await media.getResource('scheduler/avatars/u1/missing')).toBeNull();
  });

  it('destroys a resource', async () => {
    await media.destroy(PUBLIC_ID);

    expect(destroyed).toHaveLength(1);
    expect(destroyed[0]).toContain(PUBLIC_ID);
  });

  it('treats a destroy result other than ok / not found as a failure', async () => {
    server.use(
      http.post('https://api.cloudinary.com/v1_1/demo/image/destroy', () =>
        HttpResponse.json({ result: 'error' }),
      ),
    );

    await expect(media.destroy(PUBLIC_ID)).rejects.toThrow(/destroy/);
  });

  it('builds the delivery URL for this cloud', () => {
    expect(media.deliveryUrl(PUBLIC_ID, 7)).toContain(
      'https://res.cloudinary.com/demo/image/upload/',
    );
  });
});
