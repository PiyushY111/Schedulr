/** Usernames that would collide with app routes or look official. Phase 2 adds to this list. */
export const RESERVED_USERNAMES = [
  'auth',
  'app',
  'api',
  'admin',
  'l',
  /** Phase 11: `/api/v1/public/links/:token` shares the `/public/:username/…` space. */
  'links',
  /** Phase 11 M4: `/api/v1/public/polls/:token` too. */
  'polls',
  'q',
  'embed',
  'static',
  'assets',
  'health',
  'ready',
  'settings',
  'help',
  'docs',
  'www',
  'mail',
  // Top-level web routes planned in later phases
  'booking',
  'manage',
  'unsubscribe',
  'a',
  'p',
  'f',
  'w',
  'privacy',
  'terms',
  // Sub-paths of /api/v1/public (Phase 6): a user with one of these names would shadow them
  'users',
  'holds',
  'bookings',
  /** Phase 13 M4: `/api/v1/public/routing/:username/:formSlug`. */
  'routing',
  /** Phase 13 M6: `/waitlist/leave/:token` and `/api/v1/public/waitlist/…`. */
  'waitlist',
] as const;

const reserved: ReadonlySet<string> = new Set(RESERVED_USERNAMES);

export const isReservedUsername = (username: string): boolean =>
  reserved.has(username.trim().toLowerCase());
