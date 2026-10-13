import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { categoryOf, renderTemplate } from '../render';

describe('booking.follow-up', () => {
  const data = fixtures['booking.follow-up'];

  it('asks how it went, links to feedback and rebooking, with an unsubscribe footer', async () => {
    const { subject, text } = await renderTemplate('booking.follow-up', data);

    expect(subject).toBe('How was 30-minute intro?');
    expect(text).toContain(data.feedbackUrl);
    expect(text).toContain(data.rebookUrl);
    expect(text).toContain(data.unsubscribeUrl);
    expect(categoryOf('booking.follow-up')).toBe('REMINDER');
  });

  it('leaves out the feedback button without a feedback link', async () => {
    const { text } = await renderTemplate('booking.follow-up', {
      ...data,
      feedbackUrl: undefined,
    });

    expect(text).not.toContain('feedback');
  });
});

describe('booking.reschedule-requested', () => {
  const data = fixtures['booking.reschedule-requested'];

  it('explains the request, shows the owner’s note and the link to pick a new time', async () => {
    const { subject, text } = await renderTemplate('booking.reschedule-requested', data);

    expect(subject).toBe('Asha Rao asked to reschedule 30-minute intro');
    expect(text).toContain(data.ownerMessage);
    expect(text).toContain(data.rescheduleUrl);
    expect(categoryOf('booking.reschedule-requested')).toBe('TRANSACTIONAL');
  });
});

describe('booking.rescheduled with locationOnly', () => {
  it('says the details changed instead of the time', async () => {
    const { subject, text } = await renderTemplate('booking.rescheduled', {
      ...fixtures['booking.rescheduled'],
      locationOnly: true,
    });

    expect(subject).toBe('Updated: 30-minute intro with Asha Rao');
    expect(text).toContain('details of your meeting');
    expect(text).not.toContain('new time');
  });
});
