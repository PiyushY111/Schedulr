/** Formats the owner may upload (Cloudinary `format` values). */
export const AVATAR_FORMATS = ['jpg', 'png', 'webp'] as const;
/** Browser `accept` / MIME types matching AVATAR_FORMATS. */
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIN_DIMENSION = 128;
/** Beyond this, Cloudinary's megapixel limits can break the delivery transformation. */
export const AVATAR_MAX_DIMENSION = 8000;

/** Delivery transformation: 512×512 face-aware crop, WebP, auto quality (EXIF stripped). */
const AVATAR_TRANSFORMATION = 'c_fill,g_face,w_512,h_512/f_webp,q_auto';

/**
 * The avatar URL, derived (never stored) so it stays valid if the transformation changes.
 * Null when there is no avatar, or no Cloudinary account is configured.
 */
export function buildAvatarUrl(
  cloudName: string | undefined,
  publicId: string | null,
  version: number | null,
): string | null {
  if (cloudName === undefined || publicId === null || version === null) return null;
  return `https://res.cloudinary.com/${cloudName}/image/upload/${AVATAR_TRANSFORMATION}/v${String(version)}/${publicId}`;
}
