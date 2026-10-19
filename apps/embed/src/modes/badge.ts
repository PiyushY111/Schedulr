import { shadowHost } from '../styles';

import type { Popup } from './popup';

export interface BadgeOptions {
  text?: string;
  color?: string;
  position?: 'bottom-right' | 'bottom-left';
}

const HEX = /^#[0-9a-f]{3,8}$/i;

/** Floating badge: a fixed button in a shadow root that opens the popup. */
export function badge(target: Popup, options: BadgeOptions): () => void {
  const { host, root } = shadowHost();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `badge ${options.position === 'bottom-left' ? 'left' : 'right'}`;
  const text = options.text?.trim() ?? '';
  button.textContent = text === '' ? 'Book a time' : text;
  button.style.background = options.color && HEX.test(options.color) ? options.color : '#2563eb';
  button.addEventListener('click', () => {
    target.open();
  });
  root.appendChild(button);
  return () => {
    host.remove();
  };
}
