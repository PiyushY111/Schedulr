import { describe, expect, it } from 'vitest';

import { slugify } from '../slugify';

describe('slugify', () => {
  it.each([
    ['Intro Call!', 'intro-call'],
    ['  30 min — Coffee chat ☕ ', '30-min-coffee-chat'],
    ['Café Crème', 'cafe-creme'],
    ['a---b___c', 'a-b-c'],
    ['प्रिया', 'event'],
    ['', 'event'],
    ['!!!', 'event'],
  ])('%j → %j', (input, slug) => {
    expect(slugify(input)).toBe(slug);
  });

  it('trims to 60 characters without a trailing hyphen', () => {
    const slug = slugify('word '.repeat(20));

    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });
});
