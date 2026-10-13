import { describe, expect, it } from 'vitest';

import { renderTemplatePreview } from '../preview';

describe('renderTemplatePreview', () => {
  it('renders the full email (layout included) with the given values', async () => {
    const preview = await renderTemplatePreview(
      {
        trigger: 'FOLLOW_UP',
        subject: 'How was {{ event.title }}?',
        body: 'Thanks **{{ invitee.first_name }}**',
      },
      { 'event.title': 'Intro call', 'invitee.first_name': 'Ann' },
    );

    expect(preview.issues).toEqual([]);
    expect(preview.rendered?.subject).toBe('How was Intro call?');
    expect(preview.rendered?.html).toContain('Thanks <strong>Ann</strong>');
    expect(preview.rendered?.html).toContain('Sent by Scheduler.');
    expect(preview.rendered?.text).toContain('Thanks Ann');
  });

  it('returns positioned issues and no rendering for an invalid template', async () => {
    const preview = await renderTemplatePreview(
      { trigger: 'FOLLOW_UP', subject: 's', body: 'x {{ booking.cancel_reason }}' },
      {},
    );

    expect(preview.rendered).toBeNull();
    expect(preview.issues).toEqual([
      expect.objectContaining({ field: 'body', code: 'unknown_variable', line: 1, column: 3 }),
    ]);
  });

  it('checks event answer keys when given', async () => {
    const preview = await renderTemplatePreview(
      { trigger: 'BOOKING_CONFIRMED', subject: 's', body: '{{ booking.answers.nope }}' },
      {},
      { answerKeys: ['company'] },
    );

    expect(preview.issues).toEqual([expect.objectContaining({ code: 'unknown_variable' })]);
  });

  it('reports a body that renders empty instead of throwing', async () => {
    const preview = await renderTemplatePreview(
      { trigger: 'REMINDER', subject: 's', body: '{{ booking.location }}' },
      { 'booking.location': '' },
    );

    expect(preview.rendered).toBeNull();
    expect(preview.issues).toEqual([
      expect.objectContaining({ field: 'body', code: 'body_empty', line: 1, column: 1 }),
    ]);
  });
});
