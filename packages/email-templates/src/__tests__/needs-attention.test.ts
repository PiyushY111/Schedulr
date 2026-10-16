import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { renderTemplate } from '../render';

/** Phase 9 M3: the owner hears when a booking's Google event was moved or deleted outside the app. */
const moved = fixtures['booking.needs-attention'];

describe('booking.needs-attention', () => {
  it('a moved event: says where Google has it now, and that nothing changed for the invitee', async () => {
    const { subject, text } = await renderTemplate('booking.needs-attention', moved);

    expect(subject).toBe('Moved in Google Calendar: 30-minute intro with Sam Lee');
    expect(text).toContain('Google Calendar now shows');
    // 2026-10-06T06:30Z in Asia/Kolkata.
    expect(text).toContain('12:00');
    expect(text).toContain('Sam Lee still has the original time');
    expect(text).toContain(moved.bookingUrl);
  });

  it('a deleted event: asks the owner to keep or cancel the booking', async () => {
    const { subject, text } = await renderTemplate('booking.needs-attention', {
      ...moved,
      reason: 'deleted',
      googleStartUtc: undefined,
      googleEndUtc: undefined,
    });

    expect(subject).toBe('Deleted in Google Calendar: 30-minute intro with Sam Lee');
    expect(text).toContain('was deleted from your Google Calendar');
    expect(text).not.toContain('Google Calendar now shows');
  });

  it('refuses a moved notice without the new time', async () => {
    await expect(
      renderTemplate('booking.needs-attention', { ...moved, googleStartUtc: undefined }),
    ).rejects.toThrow();
  });
});
