import { mountFrame } from '../iframe';
import type { FrameOptions } from '../url';

export interface InlineOptions extends FrameOptions {
  /** Where the booking page goes (an element or a selector). */
  parent: Element;
}

/**
 * Inline mode: the booking page fills the container's width; its height follows the page (resize
 * messages). A plain placeholder holds the space until the page says it is ready.
 */
export function inline(page: URL, { parent, ...options }: InlineOptions): () => void {
  const placeholder = document.createElement('div');
  placeholder.textContent = 'Loading…';
  placeholder.setAttribute('role', 'status');
  placeholder.style.cssText = 'padding:24px;text-align:center;color:#64748b;font:14px system-ui';
  parent.appendChild(placeholder);
  const handle = mountFrame(parent, page, options, {
    onReady: () => {
      placeholder.remove();
    },
  });
  return () => {
    handle.stop();
    placeholder.remove();
    handle.frame.remove();
  };
}
