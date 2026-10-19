import type { EmbedMessage } from '../messages';

export const APP = 'https://app.example.com';
/** The embed site the frames load from (and every message comes from). */
export const FRAME = 'https://embed.app.example.com';
export const PAGE = `${APP}/priya/intro`;

/** A message from the booking page in `frame` (or from anywhere `overrides` says). */
export function post(
  frame: HTMLIFrameElement,
  data: EmbedMessage | Record<string, unknown>,
  overrides: { origin?: string; source?: unknown } = {},
) {
  window.dispatchEvent(
    new MessageEvent('message', {
      data,
      origin: overrides.origin ?? FRAME,
      source: (overrides.source ?? frame.contentWindow) as Window,
    }),
  );
}

export const msg = (type: string, extra: Record<string, unknown> = {}) => ({
  source: 'scheduler-embed',
  v: 1,
  type,
  ...extra,
});

/** The shadow roots this script added to `<body>`. */
export const shadowRoots = () =>
  [...document.querySelectorAll('[data-scheduler-embed]')].map(
    // Every host this script adds has an open shadow root.
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    (host) => (host as HTMLElement).shadowRoot!,
  );
