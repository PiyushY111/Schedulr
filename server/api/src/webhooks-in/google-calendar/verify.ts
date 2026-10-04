import { createHash, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

const MAX_HEADER = 512;
const header = z.string().min(1).max(MAX_HEADER);

/** Google's push-notification headers (lower-cased, as Node delivers them). */
const notificationSchema = z.object({
  'x-goog-channel-id': z.uuid(),
  'x-goog-resource-id': header,
  'x-goog-resource-state': z.enum(['sync', 'exists', 'not_exists']),
  'x-goog-channel-token': header,
  'x-goog-message-number': z.string().regex(/^\d{1,20}$/),
});

export type ResourceState = 'sync' | 'exists' | 'not_exists';

export interface ChannelNotification {
  channelId: string;
  resourceId: string;
  state: ResourceState;
  token: string;
  messageNumber: bigint;
}

/** What the database knows about the channel (only the token's sha256). */
export interface StoredChannel {
  calendarId: string;
  resourceId: string;
  tokenHash: string;
}

/** Null when a header is missing or malformed (→ 400). Notifications carry no body. */
export function parseNotification(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): ChannelNotification | null {
  const parsed = notificationSchema.safeParse(headers);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    channelId: data['x-goog-channel-id'],
    resourceId: data['x-goog-resource-id'],
    state: data['x-goog-resource-state'],
    token: data['x-goog-channel-token'],
    messageNumber: BigInt(data['x-goog-message-number']),
  };
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/**
 * The token proves the sender knows our secret for this channel; the resource id must match the
 * one Google returned at watch time. Compared in constant time; the raw token is never stored.
 */
export function verifyChannel(notification: ChannelNotification, stored: StoredChannel): boolean {
  const expected = Buffer.from(stored.tokenHash, 'hex');
  const actual = sha256(notification.token);
  const tokenOk = expected.length === actual.length && timingSafeEqual(expected, actual);
  return tokenOk && notification.resourceId === stored.resourceId;
}
