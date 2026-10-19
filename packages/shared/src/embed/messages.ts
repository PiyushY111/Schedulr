/**
 * Phase 12 M4: the postMessage protocol between a booking page in an embed (`/embed/...`) and
 * the host page's embed script. The script mirrors these types (it ships without dependencies).
 */

export type EmbedMessage =
  | { source: 'scheduler-embed'; v: 1; type: 'ready' }
  | { source: 'scheduler-embed'; v: 1; type: 'resize'; height: number }
  | { source: 'scheduler-embed'; v: 1; type: 'booking.completed'; payload: BookingCompleted };

export interface HostMessage {
  source: 'scheduler-host';
  v: 1;
  type: 'close-request';
}

/** D6: no PII — never the invitee's name or email. */
export interface BookingCompleted {
  bookingUid: string;
  eventSlug: string;
  startUtc: string;
  status: 'CONFIRMED' | 'PENDING';
}

const MAX_HEIGHT = 100_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export function isEmbedMessage(data: unknown): data is EmbedMessage {
  if (!isRecord(data) || data.source !== 'scheduler-embed' || data.v !== 1) return false;
  switch (data.type) {
    case 'ready':
      return true;
    case 'resize':
      return typeof data.height === 'number' && data.height > 0 && data.height < MAX_HEIGHT;
    case 'booking.completed': {
      const payload = data.payload;
      return (
        isRecord(payload) &&
        typeof payload.bookingUid === 'string' &&
        typeof payload.eventSlug === 'string' &&
        typeof payload.startUtc === 'string' &&
        (payload.status === 'CONFIRMED' || payload.status === 'PENDING')
      );
    }
    default:
      return false;
  }
}

export const isHostMessage = (data: unknown): data is HostMessage =>
  isRecord(data) &&
  data.source === 'scheduler-host' &&
  data.v === 1 &&
  data.type === 'close-request';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The host page's origin from the `embed_host` parameter, or null (then the page sends no
 * messages). Must be a bare https origin (plain http only for a local host). A forged value
 * leaks nothing: the browser drops a message whose target origin is not the real parent's.
 */
export function embedHostOf(raw: string | null): string | null {
  if (raw === null) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const secure =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  return secure && url.origin === raw.replace(/\/$/, '') ? url.origin : null;
}

export const embedMessage = {
  ready: (): EmbedMessage => ({ source: 'scheduler-embed', v: 1, type: 'ready' }),
  resize: (height: number): EmbedMessage => ({
    source: 'scheduler-embed',
    v: 1,
    type: 'resize',
    height,
  }),
  completed: (payload: BookingCompleted): EmbedMessage => ({
    source: 'scheduler-embed',
    v: 1,
    type: 'booking.completed',
    payload: {
      bookingUid: payload.bookingUid,
      eventSlug: payload.eventSlug,
      startUtc: payload.startUtc,
      status: payload.status,
    },
  }),
};
