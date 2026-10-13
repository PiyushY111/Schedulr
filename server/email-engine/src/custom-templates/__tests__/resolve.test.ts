import { describe, expect, it } from 'vitest';

import { resolveTemplate } from '../resolve';

const event = { id: 'event-row', subject: 'Event', body: 'event', updatedAt: 2 };
const global = { id: 'global-row', subject: 'Global', body: 'global', updatedAt: 1 };

describe('resolveTemplate', () => {
  it('prefers the event-specific row', () => {
    expect(resolveTemplate({ event, global })).toEqual({ source: 'event', template: event });
  });

  it('falls back to the global row when the event has none', () => {
    expect(resolveTemplate({ event: null, global })).toEqual({
      source: 'global',
      template: global,
    });
  });

  it('falls back to the built-in default when neither exists', () => {
    expect(resolveTemplate({ event: null, global: null })).toEqual({ source: 'default' });
  });
});
