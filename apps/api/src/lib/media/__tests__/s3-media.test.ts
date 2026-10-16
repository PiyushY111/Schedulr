import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createS3Media } from '../s3-media';

const ENDPOINT = 'https://s3.us-west-004.storage.test';
const KEY = 'avatars/u1/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f.webp';
const media = createS3Media({
  endpoint: ENDPOINT,
  region: 'us-west-004',
  bucket: 'schedulr',
  accessKeyId: 'key-id',
  secretAccessKey: 'key-secret',
});

const requests: Request[] = [];
const bodies: Uint8Array[] = [];
const server = setupServer(
  http.put(`${ENDPOINT}/schedulr/*`, async ({ request }) => {
    requests.push(request.clone());
    bodies.push(new Uint8Array(await request.arrayBuffer()));
    return new HttpResponse(null, { status: 200, headers: { ETag: '"abc"' } });
  }),
  http.get(`${ENDPOINT}/schedulr/*`, ({ request }) => {
    requests.push(request);
    if (new URL(request.url).pathname.endsWith('missing.webp')) {
      return new HttpResponse(
        '<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>no</Message></Error>',
        { status: 404, headers: { 'Content-Type': 'application/xml' } },
      );
    }
    return new HttpResponse(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'Content-Type': 'image/webp', 'Content-Length': '3' },
    });
  }),
  http.delete(`${ENDPOINT}/schedulr/*`, ({ request }) => {
    requests.push(request);
    return new HttpResponse(null, { status: 204 });
  }),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  requests.length = 0;
  bodies.length = 0;
});
afterAll(() => {
  server.close();
});

describe('S3-compatible media storage', () => {
  it('stores a file under its key, signed, with its type and a long-lived cache header', async () => {
    await media.put(KEY, { body: new Uint8Array([9, 8, 7]), contentType: 'image/webp' });

    const [request] = requests;
    expect(new URL(request?.url ?? '').pathname).toBe(`/schedulr/${KEY}`);
    expect(request?.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/us-west-004\/s3\/aws4_request/,
    );
    expect(request?.headers.get('content-type')).toBe('image/webp');
    expect(request?.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(bodies[0]).toEqual(new Uint8Array([9, 8, 7]));
  });

  it('reads a file back with its type', async () => {
    await expect(media.get(KEY)).resolves.toEqual({
      body: new Uint8Array([1, 2, 3]),
      contentType: 'image/webp',
    });
  });

  it('answers null for a missing file', async () => {
    await expect(media.get('avatars/u1/missing.webp')).resolves.toBeNull();
  });

  it('deletes a file', async () => {
    await media.destroy(KEY);

    expect(requests.map((request) => request.method)).toEqual(['DELETE']);
  });

  it('fails loudly when the bucket refuses (wrong key, no permission)', async () => {
    server.use(
      http.put(
        `${ENDPOINT}/schedulr/*`,
        () =>
          new HttpResponse(
            '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>no</Message></Error>',
            { status: 403, headers: { 'Content-Type': 'application/xml' } },
          ),
      ),
    );

    await expect(
      media.put(KEY, { body: new Uint8Array([1]), contentType: 'image/webp' }),
    ).rejects.toThrow();
  });
});
