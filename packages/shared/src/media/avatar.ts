/** Formats the owner may upload, as the image decoder names them. */
export const AVATAR_FORMATS = ['jpeg', 'png', 'webp'] as const;
/** Browser `accept` / MIME types matching AVATAR_FORMATS; also the upload's `Content-Type`. */
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIN_DIMENSION = 128;
/** Larger images are refused before decoding (decompression bombs). */
export const AVATAR_MAX_DIMENSION = 8000;
/** Every stored avatar is re-encoded to a square WebP of this size, without metadata. */
export const AVATAR_OUTPUT_SIZE = 512;

/** A stored avatar's id: `<user id>/<random uuid>.webp`. */
export const AVATAR_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

/** Where avatars are served (the API reads them from the private bucket). */
export const AVATAR_ROUTE_PREFIX = '/api/v1/public/avatars';

/**
 * The avatar URL, derived (never stored). Null without an avatar, or for an id from an older
 * storage provider that this API cannot serve.
 */
export function buildAvatarUrl(apiPublicUrl: string, avatarId: string | null): string | null {
  if (avatarId === null || !AVATAR_ID_PATTERN.test(avatarId)) return null;
  return `${apiPublicUrl.replace(/\/+$/, '')}${AVATAR_ROUTE_PREFIX}/${avatarId}`;
}
