import { describe, expect, it } from 'vitest';

import { copySlugCandidates, copyTitle, firstFree, slugCandidates } from '../slug';

const take = (candidates: Iterable<string>, count: number) => {
  const out: string[] = [];
  for (const candidate of candidates) {
    if (out.length === count) break;
    out.push(candidate);
  }
  return out;
};

describe('slugCandidates', () => {
  it('yields the base, then -2, -3, …', () => {
    expect(take(slugCandidates('intro'), 3)).toEqual(['intro', 'intro-2', 'intro-3']);
  });

  it('keeps suffixed candidates within 60 characters, without a trailing hyphen', () => {
    const base = `${'a'.repeat(57)}-bc`;

    const [, second] = take(slugCandidates(base), 2);

    expect(second).toBe(`${'a'.repeat(57)}-2`);
  });
});

describe('copySlugCandidates', () => {
  it.each([
    ['intro', ['intro-copy', 'intro-copy-2']],
    ['intro-copy', ['intro-copy', 'intro-copy-2']],
    ['intro-copy-4', ['intro-copy', 'intro-copy-2']],
  ])('%s → %j', (slug, expected) => {
    expect(take(copySlugCandidates(slug), 2)).toEqual(expected);
  });
});

describe('firstFree', () => {
  it('skips taken candidates, case-insensitively', () => {
    expect(firstFree(slugCandidates('intro'), ['INTRO', 'intro-2'])).toBe('intro-3');
  });
});

describe('copyTitle', () => {
  it.each([
    ['Intro call', 'Intro call (copy)'],
    ['Intro call (copy)', 'Intro call (copy)'],
    ['x'.repeat(120), `${'x'.repeat(113)} (copy)`],
  ])('%s → %s', (title, expected) => {
    expect(copyTitle(title)).toBe(expected);
  });
});
