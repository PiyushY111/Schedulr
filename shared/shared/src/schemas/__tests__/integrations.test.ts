import { describe, expect, it } from 'vitest';

import { calendarPatchSchema, calendarSettingsSchema, destinationSchema } from '../integrations';

describe('integrations bodies', () => {
  it('needs at least one calendar toggle, and only known ones', () => {
    expect(calendarPatchSchema.parse({ checkConflicts: true })).toEqual({ checkConflicts: true });
    expect(calendarPatchSchema.safeParse({}).success).toBe(false);
    expect(calendarPatchSchema.safeParse({ isDestination: true }).success).toBe(false);
  });

  it('takes a calendar id for the destination and a boolean for invites', () => {
    expect(destinationSchema.safeParse({ calendarId: 'nope' }).success).toBe(false);
    expect(
      destinationSchema.safeParse({ calendarId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' }).success,
    ).toBe(true);
    expect(calendarSettingsSchema.safeParse({ googleSendsInvites: 'yes' }).success).toBe(false);
  });
});
