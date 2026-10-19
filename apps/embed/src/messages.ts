import { FRAME_ORIGIN } from './url';

/** Phase 12 M3/M4: what a booking page in an embed tells its host page (no PII, D6). */
export type EmbedMessage =
  | { source: 'scheduler-embed'; v: 1; type: 'ready' }
  | { source: 'scheduler-embed'; v: 1; type: 'resize'; height: number }
  | {
      source: 'scheduler-embed';
      v: 1;
      type: 'booking.completed';
      payload: {
        bookingUid: string;
        eventSlug: string;
        startUtc: string;
        status: 'CONFIRMED' | 'PENDING';
      };
    };

const TYPES = ['ready', 'resize', 'booking.completed'];

export function isEmbedMessage(data: unknown): data is EmbedMessage {
  if (typeof data !== 'object' || data === null) return false;
  const message = data as Record<string, unknown>;
  if (message.source !== 'scheduler-embed' || message.v !== 1) return false;
  if (typeof message.type !== 'string' || !TYPES.includes(message.type)) return false;
  if (message.type === 'resize') {
    return typeof message.height === 'number' && message.height > 0 && message.height < 1e5;
  }
  if (message.type === 'booking.completed') {
    const payload = message.payload as Record<string, unknown> | null | undefined;
    return (
      typeof payload === 'object' && payload !== null && typeof payload.bookingUid === 'string'
    );
  }
  return true;
}

type Receiver = (message: EmbedMessage) => void;
const frames = new Map<Window, Receiver>();
let listening = false;

/**
 * One `message` listener for every frame: only the embed site's origin, only a window this script
 * created, only the protocol's shape. Anything else is ignored silently.
 */
function onMessage(event: MessageEvent) {
  if (event.origin !== FRAME_ORIGIN) return;
  const receiver = frames.get(event.source as Window);
  if (receiver && isEmbedMessage(event.data)) receiver(event.data);
}

/** Routes the protocol messages of `frame` to `receive`; returns the unsubscribe. */
export function listen(frame: HTMLIFrameElement, receive: Receiver): () => void {
  if (!listening) {
    window.addEventListener('message', onMessage);
    listening = true;
  }
  const target = frame.contentWindow;
  if (target) frames.set(target, receive);
  return () => {
    if (target) frames.delete(target);
    if (frames.size === 0 && listening) {
      window.removeEventListener('message', onMessage);
      listening = false;
    }
  };
}
