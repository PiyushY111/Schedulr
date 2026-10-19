import { emit } from '../events';
import { trapFocus } from '../focus-trap';
import type { Frame } from '../iframe';
import { mountFrame } from '../iframe';
import { shadowHost } from '../styles';
import type { FrameOptions } from '../url';

export interface Popup {
  open: () => void;
  close: () => void;
  destroy: () => void;
}

/**
 * Popup mode: a modal dialog in a shadow root. The iframe is created on first open and reused;
 * Esc, the close button and the backdrop close it; focus stays inside and returns to whatever
 * opened it; the page behind does not scroll.
 */
export function popup(page: URL, options: FrameOptions): Popup {
  let parts: {
    host: HTMLElement;
    backdrop: HTMLElement;
    close: HTMLButtonElement;
    frame: Frame;
  } | null = null;
  let opener: Element | null = null;
  let overflow = '';

  const onKey = (event: KeyboardEvent) => {
    if (!parts || parts.backdrop.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      api.close();
      return;
    }
    const root = parts.host.shadowRoot;
    trapFocus(event, [parts.close, parts.frame.frame], root?.activeElement ?? null);
  };

  function build() {
    const { host, root } = shadowHost();
    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop';
    const dialog = document.createElement('div');
    dialog.className = 'dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Book a time');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.addEventListener('click', () => {
      api.close();
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) api.close();
    });
    dialog.appendChild(close);
    backdrop.appendChild(dialog);
    root.appendChild(backdrop);
    const frame = mountFrame(dialog, page, options, { fixedHeight: true });
    document.addEventListener('keydown', onKey, true);
    return { host, backdrop, close, frame };
  }

  const api: Popup = {
    open() {
      opener = document.activeElement;
      parts ??= build();
      parts.backdrop.hidden = false;
      overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      parts.close.focus();
    },
    close() {
      if (!parts || parts.backdrop.hidden) return;
      parts.backdrop.hidden = true;
      document.body.style.overflow = overflow;
      if (opener instanceof HTMLElement) opener.focus();
      emit('close');
    },
    destroy() {
      api.close();
      document.removeEventListener('keydown', onKey, true);
      parts?.frame.stop();
      parts?.host.remove();
      parts = null;
    },
  };
  return api;
}
