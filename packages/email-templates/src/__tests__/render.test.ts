import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { registry, TEMPLATE_KEYS } from '../registry';
import type { TemplateKey } from '../registry';
import { renderTemplate, TemplateDataError } from '../render';

/** Gmail clips messages at about 102 KB; stay clear of it. */
const HTML_BUDGET_BYTES = 100 * 1024;

const byteLength = (text: string) => new TextEncoder().encode(text).length;

describe('every registry key', () => {
  it('has a fixture (nothing missed)', () => {
    expect(Object.keys(fixtures).sort()).toEqual([...TEMPLATE_KEYS].sort());
  });

  it.each(TEMPLATE_KEYS)('%s renders HTML and text within budget', async (key) => {
    const rendered = await renderTemplate(key, fixtures[key] as never);

    expect(rendered.subject.length).toBeGreaterThan(0);
    if (key !== 'raw') expect(rendered.html).toMatch(/^<!DOCTYPE html/i);
    expect(rendered.text.trim().length).toBeGreaterThan(0);
    expect(byteLength(rendered.html)).toBeLessThan(HTML_BUDGET_BYTES);
  });

  it.each(TEMPLATE_KEYS.filter((key) => key !== 'raw'))(
    '%s sets lang and has no scripts or remote fonts',
    async (key) => {
      const { html } = await renderTemplate(key, fixtures[key] as never);

      expect(html).toMatch(/<html[^>]*\slang="en"/);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/fonts\.googleapis|@font-face/i);
    },
  );

  it.each(TEMPLATE_KEYS)('%s matches its reviewed snapshot', async (key) => {
    const { subject, text } = await renderTemplate(key, fixtures[key] as never);

    expect({ subject, text }).toMatchSnapshot();
  });
});

describe('waitlist emails (Phase 13 M6)', () => {
  it('say where the person is in line, or that they are first', async () => {
    const third = await renderTemplate('waitlist.joined', fixtures['waitlist.joined']);
    const first = await renderTemplate('waitlist.joined', {
      ...fixtures['waitlist.joined'],
      position: 1,
      target: { type: 'DAY', date: '2026-10-06' },
    });

    expect(third.text).toContain('2 people are ahead of you');
    expect(first.text).toContain('You are first in line');
    expect(first.text).toMatch(/any time on Tue 6\s+Oct/);
  });

  it('give the claim link and the deadline in the reader’s zone', async () => {
    const { text, subject } = await renderTemplate('waitlist.offer', fixtures['waitlist.offer']);

    expect(subject).toBe('A time opened up: Intro call with Asha Rao');
    expect(text).toContain(fixtures['waitlist.offer'].claimUrl);
    expect(text).toMatch(/18:00\s+\(India\s+Standard\s+Time\)/);
  });
});

describe('booking emails', () => {
  const confirmed = fixtures['booking.confirmed.invitee'];

  it('list a series’ dates, each in the reader’s zone, and say so in the subject', async () => {
    const series = {
      frequency: 'WEEKLY' as const,
      occurrences: [
        { startUtc: '2026-10-06T04:30:00Z', endUtc: '2026-10-06T05:00:00Z' },
        { startUtc: '2026-10-13T04:30:00Z', endUtc: '2026-10-13T05:00:00Z' },
      ],
    };

    const { subject, text } = await renderTemplate('booking.confirmed.invitee', {
      ...confirmed,
      series,
    });
    const cancelled = await renderTemplate('booking.cancelled', {
      ...fixtures['booking.cancelled'],
      series,
    });

    expect(subject).toBe(
      `${(await renderTemplate('booking.confirmed.invitee', confirmed)).subject} (2 weekly meetings)`,
    );
    expect(text).toContain('Weekly · 2 meetings');
    expect(text).toContain('Tue, 13 Oct 2026');
    expect(cancelled.subject).toMatch(/\(2 weekly meetings\)$/);
    expect(cancelled.text).toContain('Tue, 6 Oct 2026');
  });

  it('stay under budget with a 2,000-character description', async () => {
    const { html } = await renderTemplate('booking.confirmed.invitee', {
      ...confirmed,
      description: 'Agenda item. '.repeat(154).slice(0, 2000),
    });

    expect(byteLength(html)).toBeLessThan(HTML_BUDGET_BYTES);
  });

  it('put the manage URL and the formatted time in the text part', async () => {
    const { text } = await renderTemplate('booking.confirmed.invitee', confirmed);

    expect(text).toContain(confirmed.manageUrl);
    expect(text).toContain('Tue, 6 Oct 2026, 10:00–10:30 (India Standard Time)');
  });

  it("show the same booking in each recipient's own zone", async () => {
    const kolkata = await renderTemplate('booking.confirmed.invitee', confirmed);
    const newYork = await renderTemplate('booking.confirmed.invitee', {
      ...confirmed,
      recipientTimeZone: 'America/New_York',
    });

    expect(kolkata.text).toContain('10:00–10:30 (India Standard Time)');
    expect(newYork.text).toContain('Tue, 6 Oct 2026, 00:30–01:00 (Eastern Daylight Time)');
  });

  it('give the owner a booking link instead of a manage link', async () => {
    const owner = fixtures['booking.confirmed.owner'];
    const { text } = await renderTemplate('booking.confirmed.owner', owner);

    expect(text).toContain(owner.bookingUrl);
    expect(text).toContain(owner.inviteeEmail);
  });

  it('escape invitee-controlled text in HTML', async () => {
    const { html, text } = await renderTemplate('booking.confirmed.owner', {
      ...fixtures['booking.confirmed.owner'],
      inviteeName: '<script>alert(1)</script>',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(text).toContain('<script>alert(1)</script>');
  });

  it('a reminder footer carries the unsubscribe link; a confirmation footer does not', async () => {
    const reminder = fixtures['booking.reminder'];
    const reminderMail = await renderTemplate('booking.reminder', reminder);
    const confirmation = await renderTemplate('booking.confirmed.invitee', confirmed);

    expect(reminderMail.html).toContain(reminder.unsubscribeUrl);
    expect(reminderMail.text).toContain(reminder.unsubscribeUrl);
    expect(confirmation.html).not.toMatch(/unsubscribe/i);
  });

  it('say a video link will follow when it is not ready yet', async () => {
    const { text } = await renderTemplate('booking.confirmed.invitee', {
      ...confirmed,
      location: null,
      linkPending: true,
    });

    expect(text).toMatch(/link will follow/i);
  });

  it('a cancellation shows the reason and no manage link', async () => {
    const cancelled = fixtures['booking.cancelled'];
    const { text } = await renderTemplate('booking.cancelled', cancelled);

    expect(text).toMatch(/cancelled/i);
    expect(text).toContain('Reason: Something came up');
    expect(text).not.toContain('/manage/');
  });

  it('a reschedule shows the previous time struck through and the new time', async () => {
    const { text } = await renderTemplate('booking.rescheduled', fixtures['booking.rescheduled']);

    expect(text).toContain('Previously: Mon, 5 Oct 2026, 10:00–10:30 (India Standard Time)');
    expect(text).toContain('Tue, 6 Oct 2026, 10:00–10:30 (India Standard Time)');
  });
});

describe('subjects', () => {
  it('are built from the data', async () => {
    const { subject } = await renderTemplate(
      'booking.confirmed.invitee',
      fixtures['booking.confirmed.invitee'],
    );

    expect(subject).toBe('Confirmed: 30-minute intro with Asha Rao');
  });

  it('never carry CR/LF (header injection guard)', async () => {
    const { subject } = await renderTemplate('booking.confirmed.invitee', {
      ...fixtures['booking.confirmed.invitee'],
      eventTitle: 'Intro\r\nBcc: victim@example.com',
    });

    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe('Confirmed: Intro Bcc: victim@example.com with Asha Rao');
  });

  it('of raw mail are stripped too', async () => {
    const { subject } = await renderTemplate('raw', {
      subject: 'Hi\nthere',
      html: '<p>x</p>',
      text: 'x',
    });

    expect(subject).toBe('Hi there');
  });
});

describe('data validation', () => {
  const confirmed = fixtures['booking.confirmed.invitee'];

  it('rejects a missing startUtc', async () => {
    const { startUtc: _omitted, ...rest } = confirmed;

    await expect(renderTemplate('booking.confirmed.invitee', rest as never)).rejects.toThrow(
      TemplateDataError,
    );
  });

  it('rejects a non-HTTPS manage URL', async () => {
    await expect(
      renderTemplate('booking.confirmed.invitee', {
        ...confirmed,
        manageUrl: 'http://example.com/m/1',
      }),
    ).rejects.toThrow(TemplateDataError);
  });

  it('allows plain http only for local development hosts', async () => {
    await expect(
      renderTemplate('booking.confirmed.invitee', {
        ...confirmed,
        manageUrl: 'http://localhost:5173/manage/abc',
      }),
    ).resolves.toMatchObject({ subject: expect.any(String) as string });
  });

  it('rejects an end before the start and an unknown zone', async () => {
    await expect(
      renderTemplate('booking.confirmed.invitee', { ...confirmed, endUtc: '2026-10-06T04:00:00Z' }),
    ).rejects.toThrow(TemplateDataError);
    await expect(
      renderTemplate('booking.confirmed.invitee', { ...confirmed, recipientTimeZone: 'Mars/Base' }),
    ).rejects.toThrow(TemplateDataError);
  });

  it('names the template and the failing field', async () => {
    const error = await renderTemplate('account.verify-email', {
      name: 'A',
      link: 'nope',
    } as never).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TemplateDataError);
    expect((error as TemplateDataError).template).toBe('account.verify-email');
    expect((error as TemplateDataError).message).toContain('link');
  });
});

describe('registry', () => {
  it('assigns categories that drive suppression and priority', () => {
    const categories = Object.fromEntries(
      TEMPLATE_KEYS.map((key: TemplateKey) => [key, registry[key].category]),
    );

    expect(categories).toMatchObject({
      'booking.confirmed.invitee': 'TRANSACTIONAL',
      'booking.reminder': 'REMINDER',
      'account.verify-email': 'ACCOUNT',
      'account.reset-password': 'ACCOUNT',
      'digest.agenda': 'DIGEST',
      'digest.weekly': 'DIGEST',
      raw: null,
    });
  });
});
