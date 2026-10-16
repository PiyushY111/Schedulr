import { describe, expect, it } from 'vitest';

import { eventTypeCreateSchema, eventTypeUpdateSchema } from '../event-type';

const base = { title: 'Intro call', durations: [30], defaultDuration: 30 };

describe('eventTypeCreateSchema', () => {
  it('applies defaults and sorts durations', () => {
    expect(
      eventTypeCreateSchema.parse({ ...base, durations: [60, 15, 30], defaultDuration: 30 }),
    ).toEqual({
      title: 'Intro call',
      durations: [15, 30, 60],
      defaultDuration: 30,
      visibility: 'PUBLIC',
      color: '#2563eb',
      locations: [],
    });
  });

  it('lowercases colours and keeps an optional slug and description', () => {
    expect(
      eventTypeCreateSchema.parse({ ...base, color: '#FF00AA', slug: 'intro', description: 'Hi' }),
    ).toMatchObject({ color: '#ff00aa', slug: 'intro', description: 'Hi' });
  });

  it.each([
    ['no durations', { durations: [] }, ['durations'], 'Choose at least one duration'],
    [
      'seven durations',
      { durations: [5, 10, 15, 20, 25, 30, 35], defaultDuration: 5 },
      ['durations'],
      undefined,
    ],
    [
      'a duplicate duration',
      { durations: [30, 30] },
      ['durations', 1],
      'Each duration can appear once',
    ],
    [
      'a default not in durations',
      { durations: [15, 30], defaultDuration: 45 },
      ['defaultDuration'],
      'The default duration must be one of the durations',
    ],
    ['721 minutes', { durations: [721], defaultDuration: 721 }, ['durations', 0], undefined],
    [
      '7 minutes',
      { durations: [7], defaultDuration: 7 },
      ['durations', 0],
      'Use a multiple of 5 minutes',
    ],
    ['an empty title', { title: '   ' }, ['title'], undefined],
    ['a 121-character title', { title: 't'.repeat(121) }, ['title'], undefined],
    ['a bad slug', { slug: 'Not A Slug' }, ['slug'], undefined],
    ['a bad colour', { color: 'blue' }, ['color'], undefined],
    ['a secret-ish visibility', { visibility: 'HIDDEN' }, ['visibility'], undefined],
  ])('rejects %s', (_label, patch, path, message) => {
    const result = eventTypeCreateSchema.safeParse({ ...base, ...patch });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(path);
    if (message) expect(result.error?.issues[0]?.message).toBe(message);
  });
});

describe('eventTypeUpdateSchema', () => {
  it('accepts a partial update', () => {
    expect(eventTypeUpdateSchema.parse({ title: 'New' })).toEqual({ title: 'New' });
  });

  it('checks durations against the default when both are sent', () => {
    expect(eventTypeUpdateSchema.safeParse({ durations: [15], defaultDuration: 30 }).success).toBe(
      false,
    );
  });

  it('sorts durations sent alone (the service checks them against the stored default)', () => {
    expect(eventTypeUpdateSchema.parse({ durations: [45, 15] })).toEqual({ durations: [15, 45] });
  });

  it('rejects an empty update', () => {
    expect(eventTypeUpdateSchema.safeParse({}).success).toBe(false);
  });
});
