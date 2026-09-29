const MAX_SLUG_LENGTH = 60;
const FALLBACK = 'event';

/** "Intro Call!" → "intro-call"; accents folded, other scripts dropped, at most 60 characters. */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, '');
  return slug.length > 0 ? slug : FALLBACK;
}
