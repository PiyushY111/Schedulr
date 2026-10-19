import { describe, expect, it } from 'vitest';

import { inviteAcceptSchema, teamInviteCreateSchema } from '../team';

describe('teamInviteCreateSchema', () => {
  it('normalises the email and keeps an optional name', () => {
    // Arrange
    const input = { email: '  Sam@Example.COM ', name: ' Sam Lee ' };

    // Act
    const parsed = teamInviteCreateSchema.parse(input);

    // Assert
    expect(parsed).toEqual({ email: 'sam@example.com', name: 'Sam Lee' });
  });

  it('accepts an invite without a name', () => {
    expect(teamInviteCreateSchema.safeParse({ email: 'sam@example.com' }).success).toBe(true);
  });

  it('rejects unknown fields and bad emails', () => {
    expect(teamInviteCreateSchema.safeParse({ email: 'nope' }).success).toBe(false);
    expect(
      teamInviteCreateSchema.safeParse({ email: 'sam@example.com', role: 'OWNER' }).success,
    ).toBe(false);
  });
});

describe('inviteAcceptSchema', () => {
  it('needs a name, a policy-length password and an IANA zone', () => {
    const valid = { name: 'Sam', password: 'long-enough-pass', timeZone: 'Europe/London' };

    expect(inviteAcceptSchema.safeParse(valid).success).toBe(true);
    expect(inviteAcceptSchema.safeParse({ ...valid, password: 'short' }).success).toBe(false);
    expect(inviteAcceptSchema.safeParse({ ...valid, timeZone: 'utc+1' }).success).toBe(false);
    expect(inviteAcceptSchema.safeParse({ ...valid, name: '' }).success).toBe(false);
  });
});
