import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { categoryOf, renderTemplate } from '../render';

describe('digest.agenda', () => {
  const data = fixtures['digest.agenda'];

  it('lists today’s meetings in the owner’s zone, with Join links and what needs a look', async () => {
    const { subject, text } = await renderTemplate('digest.agenda', data);

    expect(subject).toBe('Your agenda for Tue 6 Oct: 2 meetings');
    expect(text).toContain('10:00–10:30');
    expect(text).toContain('30-minute intro with Sam Lee');
    expect(text).toContain('https://meet.google.com/abc-defg-hij');
    expect(text).toContain('1 booking needs your attention');
    expect(text).toContain('1 booking has an email delivery problem');
    expect(text).toContain(data.preferencesUrl);
    expect(categoryOf('digest.agenda')).toBe('DIGEST');
  });

  it('uses the owner’s 12-hour clock', async () => {
    const { text } = await renderTemplate('digest.agenda', { ...data, timeFormat: 'H12' });

    expect(text).toContain('10:00 AM–10:30 AM');
  });

  it('says so on a day without meetings, and leaves out empty notices', async () => {
    const { subject, text } = await renderTemplate('digest.agenda', {
      ...data,
      meetings: [],
      needsAttention: 0,
      emailIssues: 0,
    });

    expect(subject).toBe('Your agenda for Tue 6 Oct: no meetings');
    expect(text).toContain('No meetings today.');
    expect(text).not.toContain('attention');
    expect(text).not.toContain('delivery problem');
  });

  it('refuses a meeting link that is not https', async () => {
    const [first] = data.meetings;
    if (first === undefined) throw new Error('the fixture has meetings');
    await expect(
      renderTemplate('digest.agenda', {
        ...data,
        meetings: [{ ...first, location: { text: 'Zoom', url: 'javascript:alert(1)' } }],
      }),
    ).rejects.toThrow();
  });
});

describe('digest.weekly', () => {
  const data = fixtures['digest.weekly'];

  it('sums up last week and lists the week ahead', async () => {
    const { subject, text } = await renderTemplate('digest.weekly', data);

    expect(subject).toBe('Your week: 5 meetings last week, 2 coming up');
    expect(text).toMatch(/Meetings:\s+5/);
    expect(text).toMatch(/Cancellations:\s+1/);
    expect(text).toMatch(/Reschedules:\s+2/);
    expect(text).toMatch(/No-shows:\s+1/);
    expect(text).toMatch(/Meeting time:\s+3 hours 30 minutes/);
    expect(text).toContain('Mon, 12 Oct');
    expect(text).toContain('Design review with Priya Nair');
    expect(categoryOf('digest.weekly')).toBe('DIGEST');
  });

  it('says when nothing is booked for the coming week', async () => {
    const { subject, text } = await renderTemplate('digest.weekly', { ...data, nextWeek: [] });

    expect(subject).toBe('Your week: 5 meetings last week, none coming up');
    expect(text).toContain('Nothing booked for the coming week yet.');
  });
});
