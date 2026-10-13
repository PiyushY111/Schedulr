import { createHmac, timingSafeEqual } from 'node:crypto';

import type { EpochMs } from '@scheduler/scheduling/time';

/**
 * Phase 10 M8 open/click tokens: `base64url("v1.<o|c>.<messageId>.<index>.<expSeconds>")` +
 * `.` + `base64url(hmac-sha256)`. The token names a stored link (message, index), never a URL,
 * so the click endpoint cannot be turned into an open redirect. Two keys verify during a
 * rotation (EMAIL_TRACKING_SECRET + EMAIL_TRACKING_SECRET_PREVIOUS); new tokens use the active one.
 */
export const TRACKING_TOKEN_TTL_MS = 180 * 24 * 3_600_000;

export type TrackingKind = 'open' | 'click';

export interface TrackingClaims {
  kind: TrackingKind;
  messageId: string;
  /** The link's position in the HTML (0 for the open pixel). */
  index: number;
}

export interface TrackingKeys {
  active: string;
  previous?: string | undefined;
}

const VERSION = 'v1';
const KIND_CODE: Record<TrackingKind, string> = { open: 'o', click: 'c' };
const KIND_OF: Record<string, TrackingKind | undefined> = { o: 'open', c: 'click' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INDEX = /^(0|[1-9]\d{0,5})$/;
const EXPIRY = /^[1-9]\d{0,11}$/;

const mac = (encoded: string, secret: string) =>
  createHmac('sha256', secret).update(`email-tracking.${encoded}`).digest();

export function signTrackingToken(
  { kind, messageId, index }: TrackingClaims,
  keys: TrackingKeys,
  now: EpochMs,
): string {
  const exp = Math.floor((now + TRACKING_TOKEN_TTL_MS) / 1000);
  const payload = [VERSION, KIND_CODE[kind], messageId, String(index), String(exp)].join('.');
  const encoded = Buffer.from(payload).toString('base64url');
  return `${encoded}.${mac(encoded, keys.active).toString('base64url')}`;
}

const signedBy = (encoded: string, given: Buffer, secret: string | undefined) => {
  if (secret === undefined) return false;
  const expected = mac(encoded, secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

function parsePayload(encoded: string, now: EpochMs): TrackingClaims | null {
  const [version, code, messageId, index, exp, ...rest] = Buffer.from(encoded, 'base64url')
    .toString()
    .split('.');
  if (version !== VERSION || rest.length > 0) return null;
  const kind = KIND_OF[code ?? ''];
  if (kind === undefined || messageId === undefined || !UUID.test(messageId)) return null;
  if (index === undefined || !INDEX.test(index) || exp === undefined || !EXPIRY.test(exp)) {
    return null;
  }
  if (Number(exp) * 1000 < now) return null;
  return { kind, messageId, index: Number(index) };
}

/** The claims of a genuine, unexpired token; null for anything else (never throws). */
export function verifyTrackingToken(
  token: string,
  keys: TrackingKeys,
  now: EpochMs,
): TrackingClaims | null {
  const [encoded, signature, ...rest] = token.split('.');
  if (encoded === undefined || encoded === '' || signature === undefined || rest.length > 0) {
    return null;
  }
  const given = Buffer.from(signature, 'base64url');
  if (!signedBy(encoded, given, keys.active) && !signedBy(encoded, given, keys.previous)) {
    return null;
  }
  return parsePayload(encoded, now);
}
