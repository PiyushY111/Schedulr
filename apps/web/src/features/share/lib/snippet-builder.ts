/**
 * Phase 12 M5: copy-ready embed snippets for the M3 script (global `Schedulr`), plus the link,
 * QR and preview URLs of the Share & embed panel. Every value is escaped for where it lands.
 */

export type EmbedMode = 'inline' | 'popup' | 'badge';
export type EmbedTheme = 'auto' | 'light' | 'dark';
export type BadgePosition = 'bottom-right' | 'bottom-left';

export interface EmbedOptions {
  mode: EmbedMode;
  /** `auto` is the embed's default, so it is never written out. */
  theme: EmbedTheme;
  hideDetails: boolean;
  /** Popup: the button's label. */
  buttonText: string;
  badgeText: string;
  /** Hex only, like the embed script; anything else is left out. */
  badgeColor: string;
  badgePosition: BadgePosition;
}

export const DEFAULT_EMBED_OPTIONS: EmbedOptions = {
  mode: 'inline',
  theme: 'auto',
  hideDetails: false,
  buttonText: 'Book a time',
  badgeText: 'Book a time',
  badgeColor: '#2563eb',
  badgePosition: 'bottom-right',
};

const HEX_COLOUR = /^#[0-9a-f]{3,8}$/i;

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

/** JSON that cannot end its `<script>` early or break a line (U+2028/9) in older parsers. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

const loader = (appOrigin: string) =>
  [
    '<script>',
    '  window.Schedulr = window.Schedulr || function () { (Schedulr.q = Schedulr.q || []).push(arguments); };',
    '</script>',
    `<script async src="${escapeHtml(appOrigin)}/embed/v1/embed.js"></script>`,
  ].join('\n');

function dataAttributes(url: string, options: EmbedOptions): string {
  return [
    `data-url="${escapeHtml(url)}"`,
    ...(options.theme === 'auto' ? [] : [`data-theme="${options.theme}"`]),
    ...(options.hideDetails ? ['data-hide-details'] : []),
  ].join(' ');
}

function badgeCall(url: string, options: EmbedOptions): string {
  const text = options.badgeText.trim();
  const args = {
    url,
    ...(options.theme === 'auto' ? {} : { theme: options.theme }),
    ...(options.hideDetails ? { hideDetails: true } : {}),
    ...(text === '' ? {} : { text }),
    ...(HEX_COLOUR.test(options.badgeColor) ? { color: options.badgeColor } : {}),
    ...(options.badgePosition === 'bottom-left' ? { position: options.badgePosition } : {}),
  };
  return `<script>\n  Schedulr('badge', ${scriptJson(args)});\n</script>`;
}

/** The HTML to paste into a site: the element (or badge call) and the script loader. */
export function buildSnippet(url: string, options: EmbedOptions): string {
  const appOrigin = new URL(url).origin;
  if (options.mode === 'badge') return `${loader(appOrigin)}\n${badgeCall(url, options)}`;
  const element =
    options.mode === 'inline'
      ? `<div data-scheduler-inline ${dataAttributes(url, options)}></div>`
      : `<button type="button" data-scheduler-popup ${dataAttributes(url, options)}>${escapeHtml(
          options.buttonText.trim() || DEFAULT_EMBED_OPTIONS.buttonText,
        )}</button>`;
  return `${element}\n${loader(appOrigin)}`;
}

export interface UtmFields {
  source: string;
  medium: string;
  campaign: string;
}

const UTM_KEYS: readonly (keyof UtmFields)[] = ['source', 'medium', 'campaign'];

/** The booking link with the filled-in `utm_*` parameters, for the owner's own analytics. */
export function withUtm(url: string, utm: UtmFields): string {
  const out = new URL(url);
  for (const key of UTM_KEYS) {
    const trimmed = utm[key].trim();
    if (trimmed !== '') out.searchParams.set(`utm_${key}`, trimmed);
  }
  return out.toString();
}

/** `/<username>/<event>` of a booking link. */
const eventPath = (bookingUrl: string) => new URL(bookingUrl).pathname.replace(/\/+$/, '');

/** The API's QR code for the event (it encodes the link with `utm_source=qr`). */
export function qrUrl(
  apiBase: string,
  bookingUrl: string,
  format: 'svg' | 'png',
  size?: number,
): string {
  const base = `${apiBase.replace(/\/+$/, '')}/public${eventPath(bookingUrl)}/qr.${format}`;
  return size === undefined ? base : `${base}?size=${String(size)}`;
}

/** The embed page itself, as the snippet would frame it (the panel's live preview). */
export function previewUrl(
  embedOrigin: string,
  bookingUrl: string,
  options: EmbedOptions,
  host: string,
): string {
  const out = new URL(`/embed${eventPath(bookingUrl)}`, embedOrigin);
  out.searchParams.set('embed_host', host);
  if (options.theme !== 'auto') out.searchParams.set('theme', options.theme);
  if (options.hideDetails) out.searchParams.set('hide_details', '1');
  return out.toString();
}
