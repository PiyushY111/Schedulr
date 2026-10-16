import { describe, expect, it } from 'vitest';

import {
  AVATAR_FORMATS,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_DIMENSION,
  buildAvatarUrl,
} from '../avatar';

const ID = '0b7e5a52-3f0e-4c1d-9a7b-2f6c8d9e0a1b/7f7c2c1e-9a55-4d8e-9c0f-3a1b2c3d4e5f.webp';

describe('avatar constants', () => {
  it('allows JPEG, PNG and WebP up to 5 MB, at least 128 px', () => {
    expect(AVATAR_FORMATS).toEqual(['jpeg', 'png', 'webp']);
    expect(AVATAR_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(AVATAR_MIN_DIMENSION).toBe(128);
    expect(AVATAR_MAX_DIMENSION).toBe(8000);
  });
});

describe('buildAvatarUrl', () => {
  it('points at the API route that serves the stored file', () => {
    expect(buildAvatarUrl('https://schedulr.example.com/', ID)).toBe(
      `https://schedulr.example.com/api/v1/public/avatars/${ID}`,
    );
  });

  it('is null without an avatar', () => {
    expect(buildAvatarUrl('https://schedulr.example.com', null)).toBeNull();
  });

  it('is null for an id it cannot serve (another provider, or a path trick)', () => {
    expect(buildAvatarUrl('https://x.test', 'scheduler/avatars/u1/abc')).toBeNull();
    expect(buildAvatarUrl('https://x.test', `../${ID}`)).toBeNull();
  });
});
