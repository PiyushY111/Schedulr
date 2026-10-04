import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseNotification, verifyChannel } from '../verify';

const CHANNEL = '9f6f1f0e-2d1c-4a7b-8e5f-1c2d3e4f5a6b';
const TOKEN = 'channel-token-from-google';
const headers = (overrides: Record<string, string | undefined> = {}) => ({
  'x-goog-channel-id': CHANNEL,
  'x-goog-resource-id': 'resource-1',
  'x-goog-resource-state': 'exists',
  'x-goog-channel-token': TOKEN,
  'x-goog-message-number': '42',
  'x-goog-channel-expiration': 'Tue, 13 Oct 2026 12:00:00 GMT',
  ...overrides,
});
const stored = {
  calendarId: 'cal-1',
  resourceId: 'resource-1',
  tokenHash: createHash('sha256').update(TOKEN).digest('hex'),
};

describe('parseNotification', () => {
  it('reads Google’s channel headers', () => {
    expect(parseNotification(headers())).toEqual({
      channelId: CHANNEL,
      resourceId: 'resource-1',
      state: 'exists',
      token: TOKEN,
      messageNumber: 42n,
    });
  });

  it.each([
    ['a missing channel id', { 'x-goog-channel-id': undefined }],
    ['a channel id that is not a uuid', { 'x-goog-channel-id': 'nope' }],
    ['an unknown resource state', { 'x-goog-resource-state': 'deleted' }],
    ['a missing token', { 'x-goog-channel-token': undefined }],
    ['a non-numeric message number', { 'x-goog-message-number': '4x' }],
  ])('rejects %s', (_name, overrides) => {
    expect(parseNotification(headers(overrides))).toBeNull();
  });
});

describe('verifyChannel', () => {
  const notification = () => parseNotification(headers());

  it('accepts the right token for the right resource', () => {
    const parsed = notification();
    expect(parsed !== null && verifyChannel(parsed, stored)).toBe(true);
  });

  it('refuses a wrong token', () => {
    const parsed = parseNotification(headers({ 'x-goog-channel-token': 'guess' }));
    expect(parsed !== null && verifyChannel(parsed, stored)).toBe(false);
  });

  it('refuses another resource', () => {
    const parsed = parseNotification(headers({ 'x-goog-resource-id': 'resource-2' }));
    expect(parsed !== null && verifyChannel(parsed, stored)).toBe(false);
  });
});
