import { SLUG_MAX_LENGTH } from '@scheduler/shared';

const TITLE_MAX_LENGTH = 120;
const COPY_TITLE = ' (copy)';
const COPY_SLUG = /-copy(?:-\d+)?$/;

/** `base` with `suffix` appended, the base cut so the result stays a valid slug. */
function withSuffix(base: string, suffix: string): string {
  return `${base.slice(0, SLUG_MAX_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`;
}

/** base, base-2, base-3, … */
export function* slugCandidates(base: string): Generator<string> {
  yield base;
  for (let n = 2; ; n += 1) yield withSuffix(base, `-${String(n)}`);
}

/** The slug without a trailing `-copy` / `-copy-N`. */
export const copyBase = (slug: string): string => slug.replace(COPY_SLUG, '') || slug;

/** For a duplicate: `<base>-copy`, `<base>-copy-2`, … where an earlier `-copy[-N]` is dropped. */
export function* copySlugCandidates(slug: string): Generator<string> {
  const base = copyBase(slug);
  yield withSuffix(base, '-copy');
  for (let n = 2; ; n += 1) yield withSuffix(base, `-copy-${String(n)}`);
}

/** Suffixes stay under this length (`-copy-99999`), so every candidate starts with this. */
const MAX_SUFFIX_LENGTH = 11;

/** A prefix shared by all candidates of `base`, for fetching the taken ones in one query. */
export const candidatePrefix = (base: string): string =>
  base.slice(0, SLUG_MAX_LENGTH - MAX_SUFFIX_LENGTH);

/** The first candidate not in `taken` (slugs are case-insensitive). */
export function firstFree(candidates: Iterable<string>, taken: Iterable<string>): string {
  const used = new Set([...taken].map((slug) => slug.toLowerCase()));
  for (const candidate of candidates) {
    if (!used.has(candidate)) return candidate;
  }
  /* c8 ignore next: the generators are infinite */
  throw new Error('No free slug');
}

/** "Intro" → "Intro (copy)"; a copy's copy keeps a single "(copy)"; at most 120 characters. */
export function copyTitle(title: string): string {
  const base = title.endsWith(COPY_TITLE) ? title.slice(0, -COPY_TITLE.length) : title;
  return `${base.slice(0, TITLE_MAX_LENGTH - COPY_TITLE.length).trimEnd()}${COPY_TITLE}`;
}
