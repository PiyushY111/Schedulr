import { describe, expect, it } from 'vitest';

import { insertVariable, issuesFor, slotLabel, templateEditorPath } from '../lib/editor.ts';

describe('slotLabel', () => {
  it('names the email and who receives it', () => {
    expect(slotLabel({ trigger: 'BOOKING_CONFIRMED', audience: 'INVITEE' })).toEqual({
      title: 'Booking confirmed',
      audience: 'To the invitee',
    });
    expect(slotLabel({ trigger: 'REMINDER', audience: 'OWNER' }).audience).toBe('To you');
  });
});

describe('templateEditorPath', () => {
  it('builds the editor route, scoped to an event when given', () => {
    expect(templateEditorPath({ trigger: 'FOLLOW_UP', audience: 'INVITEE' })).toBe(
      '/app/settings/notifications/templates/FOLLOW_UP/INVITEE',
    );
    expect(templateEditorPath({ trigger: 'REMINDER', audience: 'OWNER' }, 'evt-1')).toBe(
      '/app/settings/notifications/templates/REMINDER/OWNER?eventTypeId=evt-1',
    );
  });
});

describe('insertVariable', () => {
  it('replaces the selection with {{ name }} and puts the caret after it', () => {
    expect(insertVariable('Hi , bye', 3, 3, 'invitee.name')).toEqual({
      value: 'Hi {{ invitee.name }}, bye',
      caret: 21,
    });
    expect(insertVariable('Hi NAME', 3, 7, 'owner.name')).toEqual({
      value: 'Hi {{ owner.name }}',
      caret: 19,
    });
  });
});

describe('issuesFor', () => {
  it('splits issues per field and formats their position', () => {
    const issues = [
      { field: 'subject' as const, code: 'x', message: 'Bad subject', line: 1, column: 4 },
      { field: 'body' as const, code: 'y', message: 'Bad body', line: 3, column: 2 },
    ];

    expect(issuesFor(issues, 'body')).toEqual(['Line 3, column 2: Bad body']);
    expect(issuesFor(issues, 'subject')).toEqual(['Column 4: Bad subject']);
  });
});
