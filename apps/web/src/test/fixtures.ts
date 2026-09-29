import type { Me, PublicProfile } from '@scheduler/shared';

/** Where the app's client sends requests in tests (jsdom origin + VITE_API_URL). */
export const API = `${window.location.origin}/api/v1`;

export const owner: Me = {
  id: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
  email: 'jane@example.com',
  emailVerified: true,
  name: 'Jane Doe',
  username: 'jane',
  bio: 'I schedule things.',
  avatarUrl: null,
  timeZone: 'Asia/Kolkata',
  locale: 'en',
  weekStart: 'MONDAY',
  timeFormat: 'H24',
  hasPassword: true,
  googleLinked: false,
};

export const janePublic: PublicProfile = {
  username: 'jane',
  name: 'Jane Doe',
  bio: 'I schedule things.',
  avatarUrl: null,
  timeZone: 'Asia/Kolkata',
};

export const failure = (code: string, message = code, details?: unknown) => ({
  success: false,
  error: { code, message, requestId: 'req-test', ...(details === undefined ? {} : { details }) },
});
