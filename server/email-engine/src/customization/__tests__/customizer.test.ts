import { describe, expect, it, vi } from 'vitest';

import { fixtures } from '@scheduler/email-templates';
import { toIsoUtc } from '@scheduler/scheduling';

import { createTemplateCustomizer } from '../customizer';
import type { TemplateLookup } from '../customizer';

const UPDATED = Date.UTC(2026, 9, 1, 12);
const row = (subject: string, body: string, id = 'tpl-1') => ({
  id,
  subject,
  body,
  updatedAt: UPDATED,
});

const lookup = (candidates: Awaited<ReturnType<TemplateLookup['candidates']>>) =>
  ({
    candidates: vi.fn<TemplateLookup['candidates']>(() => Promise.resolve(candidates)),
  }) satisfies TemplateLookup;

const confirmation = {
  template: 'booking.confirmed.invitee' as const,
  data: fixtures['booking.confirmed.invitee'],
  to: 'sam.lee@example.com',
  bookingId: 'booking-1',
};

describe('createTemplateCustomizer', () => {
  it('renders the event-specific template in the standard layout and names its version', async () => {
    const templates = lookup({
      event: row('Hey {{ invitee.first_name }}', 'See you **{{ booking.date }}**', 'evt-1'),
      global: row('Global', 'global'),
    });
    const customizer = createTemplateCustomizer({ lookup: templates });

    const result = await customizer.customize(confirmation);

    expect(templates.candidates).toHaveBeenCalledWith('booking-1', {
      trigger: 'BOOKING_CONFIRMED',
      audience: 'INVITEE',
    });
    expect(result).toMatchObject({
      kind: 'custom',
      source: `custom:evt-1@${toIsoUtc(UPDATED)}`,
      rendered: { subject: 'Hey Sam' },
    });
    if (result.kind !== 'custom') throw new Error('expected custom');
    expect(result.rendered.html).toContain('See you <strong>Tue, 6 Oct 2026</strong>');
    expect(result.rendered.html).toContain('Sent by Scheduler.');
    expect(result.rendered.text).toContain('See you Tue, 6 Oct 2026');
  });

  it('uses the global template when the event has none', async () => {
    const customizer = createTemplateCustomizer({
      lookup: lookup({ event: null, global: row('Global {{ event.title }}', 'Hi', 'glb') }),
    });

    const result = await customizer.customize(confirmation);

    expect(result).toMatchObject({
      kind: 'custom',
      rendered: { subject: 'Global 30-minute intro' },
    });
  });

  it('keeps the built-in template when there is no override', async () => {
    const customizer = createTemplateCustomizer({ lookup: lookup({ event: null, global: null }) });

    expect(await customizer.customize(confirmation)).toEqual({ kind: 'default' });
  });

  it('falls back to the default, naming the template and the error, when rendering fails', async () => {
    const customizer = createTemplateCustomizer({
      // A stored row that no longer validates (e.g. a variable removed from the whitelist).
      lookup: lookup({ event: null, global: row('s', '{{ booking.cancel_reason }}', 'broken') }),
    });

    expect(await customizer.customize(confirmation)).toEqual({
      kind: 'fallback',
      templateId: 'broken',
      error: 'The template does not validate',
    });
  });

  it('never looks anything up for mail without a booking or that cannot be customized', async () => {
    const templates = lookup({ event: null, global: null });
    const customizer = createTemplateCustomizer({ lookup: templates });

    expect(await customizer.customize({ ...confirmation, bookingId: undefined })).toEqual({
      kind: 'default',
    });
    expect(
      await customizer.customize({
        template: 'account.verify-email',
        data: fixtures['account.verify-email'],
        to: 'a@b.test',
        bookingId: 'booking-1',
      }),
    ).toEqual({ kind: 'default' });
    expect(templates.candidates).not.toHaveBeenCalled();
  });

  it('carries the reminder unsubscribe link into the footer', async () => {
    const customizer = createTemplateCustomizer({
      lookup: lookup({ event: null, global: row('Soon', 'Starts {{ booking.starts_in }}') }),
    });

    const result = await customizer.customize({
      template: 'booking.reminder',
      data: fixtures['booking.reminder'],
      to: 'asha@example.com',
      bookingId: 'booking-1',
    });

    if (result.kind !== 'custom') throw new Error('expected custom');
    expect(result.rendered.text).toContain(fixtures['booking.reminder'].unsubscribeUrl);
  });
});
