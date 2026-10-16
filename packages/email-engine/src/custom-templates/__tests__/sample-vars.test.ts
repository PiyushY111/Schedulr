import { describe, expect, it } from 'vitest';

import { sampleVars } from '../sample-vars';
import { NOTIFICATION_TRIGGERS, variablesFor } from '../whitelist';

describe('sampleVars', () => {
  it.each(NOTIFICATION_TRIGGERS)('fills every %s variable with a non-empty example', (trigger) => {
    const vars = sampleVars(trigger);
    for (const { name } of variablesFor(trigger)) {
      if (name.endsWith('.*')) continue;
      expect(vars[name], name).toEqual(expect.any(String));
      expect(vars[name]?.length, name).toBeGreaterThan(0);
    }
  });

  it('includes example answers for confirmation previews', () => {
    expect(sampleVars('BOOKING_CONFIRMED')['booking.answers.company']).toBe('Acme Ltd');
    expect(sampleVars('REMINDER')['booking.answers.company']).toBeUndefined();
  });

  it('uses https links so previews show working anchors', () => {
    expect(sampleVars('FOLLOW_UP')['booking.feedback_url']).toMatch(/^https:\/\//);
  });
});
