import { emit } from './events';
import type { EmbedMessage } from './messages';
import { listen } from './messages';
import type { FrameOptions } from './url';
import { frameUrl } from './url';

export interface Frame {
  frame: HTMLIFrameElement;
  /** Stops listening to the frame's messages. */
  stop: () => void;
}

/**
 * Puts the booking page iframe into `parent` and routes its messages: `ready`, `resize`
 * (applied to the frame's height unless `fixedHeight`) and `booking.completed` reach the host
 * page's handlers. The frame's window exists once it is in the document, so it is inserted first.
 */
export function mountFrame(
  parent: Node,
  page: URL,
  options: FrameOptions,
  extra: { onReady?: () => void; fixedHeight?: boolean } = {},
): Frame {
  const frame = document.createElement('iframe');
  frame.src = frameUrl(page, options, window.location.origin);
  frame.title = 'Booking page';
  frame.setAttribute('loading', 'lazy');
  frame.style.cssText = 'border:0;width:100%;min-height:600px;display:block';
  parent.appendChild(frame);
  const receive = (message: EmbedMessage) => {
    if (message.type === 'ready') {
      extra.onReady?.();
      emit('ready');
    } else if (message.type === 'resize') {
      if (!extra.fixedHeight) frame.style.height = `${String(Math.ceil(message.height))}px`;
      emit('resize', { height: message.height });
    } else {
      emit('booking.completed', message.payload);
    }
  };
  return { frame, stop: listen(frame, receive) };
}
