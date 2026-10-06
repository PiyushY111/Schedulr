import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { renderTemplate } from '../render';

/** Phase 9 M6: after the yearly import, the owner is asked to review next year's holidays. */
const review = fixtures['account.holidays-review'];

describe('account.holidays-review', () => {
  it('names the country, the year and how many dates were closed, with a review link', async () => {
    const { subject, text } = await renderTemplate('account.holidays-review', review);

    expect(subject).toBe('Review your 2027 holidays');
    expect(text).toContain('Hi Asha Rao');
    expect(text).toContain('14 public holidays in India for 2027');
    expect(text).toContain(review.reviewUrl);
  });

  it('says "1 public holiday" for a single date', async () => {
    const { text } = await renderTemplate('account.holidays-review', { ...review, imported: 1 });

    expect(text).toContain('1 public holiday in India');
  });

  it('refuses a non-https review link', async () => {
    await expect(
      renderTemplate('account.holidays-review', { ...review, reviewUrl: 'http://evil.example' }),
    ).rejects.toThrow();
  });
});
