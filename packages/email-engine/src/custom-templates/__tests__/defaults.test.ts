import { describe, expect, it } from 'vitest';

import { TEMPLATE_SLOTS } from '@scheduler/shared';

import { defaultTemplate } from '../defaults';
import { renderCustomTemplate } from '../render';
import { sampleVars } from '../sample-vars';
import { validateTemplate } from '../validate';

describe('defaultTemplate', () => {
  it.each(TEMPLATE_SLOTS.map((slot) => [`${slot.trigger}/${slot.audience}`, slot] as const))(
    '%s is valid Markdown-lite that renders with sample values',
    (_name, { trigger, audience }) => {
      const source = defaultTemplate(trigger, audience);
      const template = { trigger, ...source };

      expect(validateTemplate(template)).toEqual([]);
      const rendered = renderCustomTemplate(template, sampleVars(trigger));
      expect(rendered.subject.length).toBeGreaterThan(0);
      expect(rendered.text).not.toContain('{{');
    },
  );

  it('words owner emails for the owner', () => {
    expect(defaultTemplate('BOOKING_CONFIRMED', 'OWNER').subject).toBe(
      'New booking: {{ invitee.name }} — {{ event.title }}',
    );
    expect(defaultTemplate('BOOKING_CONFIRMED', 'INVITEE').subject).toBe(
      'Confirmed: {{ event.title }} with {{ owner.name }}',
    );
  });

  it('throws for a slot that cannot be customized', () => {
    expect(() => defaultTemplate('FOLLOW_UP', 'OWNER')).toThrow('No default for FOLLOW_UP/OWNER');
  });
});
