import { describe, expect, it } from 'vitest';

import { renderCustomMessage } from '../custom/render-custom-message';

const body = {
  preheader: 'Your Intro call is booked',
  bodyHtml: '<p>Hi <strong>Ann</strong>,</p>\n<ul><li>Monday</li></ul>',
  bodyText: 'Hi Ann,\n\n- Monday',
};

describe('renderCustomMessage', () => {
  it('wraps the rendered body in the standard layout, untouched', async () => {
    const { html } = await renderCustomMessage(body);

    expect(html).toContain('<p>Hi <strong>Ann</strong>,</p>');
    expect(html).toContain('<ul><li>Monday</li></ul>');
    expect(html).toContain('Your Intro call is booked');
    expect(html).toContain('Sent by Scheduler.');
    expect(html).not.toContain('Unsubscribe from reminders');
  });

  it('keeps the plain-text body as rendered and adds the footer', async () => {
    const { text } = await renderCustomMessage(body);

    expect(text).toBe('Hi Ann,\n\n- Monday\n\n--\nSent by Scheduler.');
  });

  it('adds the reminder unsubscribe link to both parts', async () => {
    const unsubscribeUrl = 'https://app.example.test/unsubscribe/tok';
    const { html, text } = await renderCustomMessage({ ...body, unsubscribeUrl });

    expect(html).toContain('Unsubscribe from reminders');
    expect(html).toContain(unsubscribeUrl);
    expect(text).toContain(`Unsubscribe from reminders: ${unsubscribeUrl}`);
  });
});
