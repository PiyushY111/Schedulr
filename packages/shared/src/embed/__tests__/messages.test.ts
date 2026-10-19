import { describe, expect, it } from 'vitest';

import { embedHostOf, embedMessage, isEmbedMessage, isHostMessage } from '../messages';

const base = { source: 'scheduler-embed', v: 1 };
const completed = {
  bookingUid: 'bk1',
  eventSlug: 'intro',
  startUtc: '2026-10-05T10:00:00Z',
  status: 'CONFIRMED' as const,
};

describe('isEmbedMessage', () => {
  it.each([
    ['ready', { ...base, type: 'ready' }],
    ['a resize', { ...base, type: 'resize', height: 640 }],
    ['a completion', { ...base, type: 'booking.completed', payload: completed }],
  ])('accepts %s', (_name, data) => {
    expect(isEmbedMessage(data)).toBe(true);
  });

  it.each([
    ['another version', { ...base, v: 2, type: 'ready' }],
    ['another source', { source: 'other', v: 1, type: 'ready' }],
    ['an unknown type', { ...base, type: 'navigate' }],
    ['a resize without a number', { ...base, type: 'resize', height: '640' }],
    ['a huge resize', { ...base, type: 'resize', height: 1e6 }],
    [
      'a completion with an odd status',
      { ...base, type: 'booking.completed', payload: { ...completed, status: 'X' } },
    ],
    ['a string', 'ready'],
    ['null', null],
  ])('rejects %s', (_name, data) => {
    expect(isEmbedMessage(data)).toBe(false);
  });

  it('accepts only the host’s close request', () => {
    expect(isHostMessage({ source: 'scheduler-host', v: 1, type: 'close-request' })).toBe(true);
    expect(isHostMessage({ source: 'scheduler-host', v: 1, type: 'other' })).toBe(false);
  });
});

describe('embedMessage.completed', () => {
  it('carries only the four public fields, never personal data (D6)', () => {
    const message = embedMessage.completed({
      ...completed,
      inviteeEmail: 'sam@example.com',
      inviteeName: 'Sam',
    } as typeof completed);

    expect(message).toEqual({ ...base, type: 'booking.completed', payload: completed });
  });
});

describe('embedHostOf', () => {
  it.each([
    ['https://host.example', 'https://host.example'],
    ['https://host.example:8443', 'https://host.example:8443'],
    ['http://localhost:8080', 'http://localhost:8080'],
    ['https://host.example/', 'https://host.example'],
  ])('accepts %s', (raw, origin) => {
    expect(embedHostOf(raw)).toBe(origin);
  });

  it.each([
    ['nothing', null],
    ['plain http elsewhere', 'http://host.example'],
    ['a path', 'https://host.example/page'],
    ['a wildcard', '*'],
    ['javascript', 'javascript:alert(1)'],
    ['garbage', 'not a url'],
  ])('rejects %s', (_name, raw) => {
    expect(embedHostOf(raw)).toBeNull();
  });
});
