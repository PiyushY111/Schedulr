import sharp from 'sharp';

import {
  AVATAR_FORMATS,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_DIMENSION,
  AVATAR_OUTPUT_SIZE,
} from '@scheduler/shared';

const FORMATS: ReadonlySet<string> = new Set(AVATAR_FORMATS);
const WEBP_QUALITY = 82;

const withinBounds = (side: number | undefined) =>
  side !== undefined && side >= AVATAR_MIN_DIMENSION && side <= AVATAR_MAX_DIMENSION;

/**
 * Checks an uploaded avatar and re-encodes it: a 512×512 WebP cropped around the most interesting
 * region, turned upright, with every metadata block (EXIF, GPS, ICC) dropped. Null when the bytes
 * are not an acceptable image. Re-encoding means only pixels we produced are ever served.
 */
export async function normalizeAvatar(input: Uint8Array): Promise<Uint8Array | null> {
  if (input.byteLength === 0 || input.byteLength > AVATAR_MAX_BYTES) return null;
  // Refuse oversized images from the header, before decoding any pixels.
  const limitInputPixels = AVATAR_MAX_DIMENSION * AVATAR_MAX_DIMENSION;
  try {
    const meta = await sharp(input, { limitInputPixels }).metadata();
    if (!FORMATS.has(meta.format) || !withinBounds(meta.width) || !withinBounds(meta.height)) {
      return null;
    }
    const output = await sharp(input, { limitInputPixels, failOn: 'error' })
      .rotate()
      .resize(AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE, { fit: 'cover', position: 'attention' })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
    return new Uint8Array(output);
  } catch {
    // Not an image, truncated, or over the pixel limit.
    return null;
  }
}
