import * as React from 'react';

import { embedMessage, isHostMessage } from '@scheduler/shared';
import type { BookingCompleted, EmbedMessage } from '@scheduler/shared';

/** A height change smaller than this is not worth a message (scrollbars, sub-pixel layout). */
export const RESIZE_MIN_PX = 4;

/**
 * Phase 12 M4: the frame's side of the protocol. Messages go only to `host` (the validated
 * `embed_host`; the browser drops them if the real parent is another origin) and nothing is sent
 * without one. Sends `ready` once, `resize` when the root's height changes by ≥ 4 px (at most
 * once per animation frame), and `booking.completed` on request. Listens only to the parent
 * window at `host`, and only for the close request.
 */
export function useEmbedBridge(
  host: string | null,
  root: React.RefObject<HTMLElement | null>,
  onCloseRequest: () => void,
) {
  const post = React.useCallback(
    (message: EmbedMessage) => {
      if (host === null || window.parent === window) return;
      window.parent.postMessage(message, host);
    },
    [host],
  );

  React.useEffect(() => {
    post(embedMessage.ready());
  }, [post]);

  React.useEffect(() => {
    const element = root.current;
    if (host === null || element === null || typeof ResizeObserver === 'undefined') return;
    let last = 0;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const height = Math.ceil(element.getBoundingClientRect().height);
        if (Math.abs(height - last) < RESIZE_MIN_PX) return;
        last = height;
        post(embedMessage.resize(height));
      });
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [host, post, root]);

  React.useEffect(() => {
    if (host === null) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== host || event.source !== window.parent) return;
      if (isHostMessage(event.data)) onCloseRequest();
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [host, onCloseRequest]);

  return {
    completed: React.useCallback(
      (payload: BookingCompleted) => {
        post(embedMessage.completed(payload));
      },
      [post],
    ),
  };
}
