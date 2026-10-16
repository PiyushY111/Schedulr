import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { normalizeAvatar } from '../avatar-image';

const image = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } })
    .toFormat(format)
    .toBuffer();

describe('normalizeAvatar', () => {
  it.each(['png', 'jpeg', 'webp'] as const)(
    're-encodes a %s into a 512×512 WebP',
    async (format) => {
      const output = await normalizeAvatar(await image(800, 600, format));

      const meta = await sharp(output ?? new Uint8Array()).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });
    },
  );

  it('drops EXIF metadata (camera, GPS)', async () => {
    const withExif = await sharp(await image(400, 400, 'jpeg'))
      .withExif({ IFD0: { Make: 'Camera', Artist: 'Someone' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    const output = await normalizeAvatar(withExif);

    expect((await sharp(output ?? new Uint8Array()).metadata()).exif).toBeUndefined();
  });

  it.each([
    ['a GIF', () => image(400, 400, 'gif')],
    ['a 64×64 image', () => image(64, 64)],
    ['a 9000×200 image', () => image(9000, 200)],
    ['bytes that are not an image', () => Promise.resolve(Buffer.from('<svg onload="x">'))],
    ['an empty body', () => Promise.resolve(Buffer.alloc(0))],
    ['a file over 5 MB', () => Promise.resolve(Buffer.alloc(5 * 1024 * 1024 + 1))],
  ])('refuses %s', async (_label, make) => {
    await expect(normalizeAvatar(await make())).resolves.toBeNull();
  });

  it('refuses a truncated image', async () => {
    const png = await image(400, 400);

    await expect(normalizeAvatar(png.subarray(0, png.length / 2))).resolves.toBeNull();
  });
});
