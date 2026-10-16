import { describe, expect, it } from 'vitest';

import {
  AVATAR_FORMATS,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_DIMENSION,
  buildAvatarUrl,
} from '../avatar';

describe('avatar constants', () => {
  it('allows jpg, png and webp up to 5 MB, at least 128 px', () => {
    expect(AVATAR_FORMATS).toEqual(['jpg', 'png', 'webp']);
    expect(AVATAR_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(AVATAR_MIN_DIMENSION).toBe(128);
    expect(AVATAR_MAX_DIMENSION).toBe(8000);
  });
});

describe('buildAvatarUrl', () => {
  it('delivers a 512×512 face-cropped WebP, versioned for cache busting', () => {
    expect(buildAvatarUrl('demo', 'scheduler/avatars/u1/abc', 1719000000)).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_fill,g_face,w_512,h_512/f_webp,q_auto/v1719000000/scheduler/avatars/u1/abc',
    );
  });

  it('is null without an avatar or a cloud name', () => {
    expect(buildAvatarUrl('demo', null, null)).toBeNull();
    expect(buildAvatarUrl(undefined, 'x', 1)).toBeNull();
  });
});
