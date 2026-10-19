import type { Handler } from './events';
import { clearHandlers, off, on } from './events';
import type { BadgeOptions } from './modes/badge';
import { badge } from './modes/badge';
import { inline } from './modes/inline';
import type { Popup } from './modes/popup';
import { popup } from './modes/popup';
import type { FrameOptions } from './url';
import { bookingUrl } from './url';

/** What a host page passes to `Schedulr('inline' | 'popup' | 'badge', options)`. */
type CommandOptions = Partial<FrameOptions> &
  BadgeOptions & { parent?: Element | string; trigger?: Element | string };

const READY = 'data-scheduler-ready';
let cleanups: (() => void)[] = [];
let lastPopup: Popup | null = null;
let debug = false;

/** Problems are silent unless the page asked: `Schedulr('debug', true)`. */
const warn = (message: string) => {
  // eslint-disable-next-line no-console -- opt-in output for the host page's developer (M3).
  if (debug) console.warn(`[Schedulr] ${message}`);
};

const elementOf = (target: unknown): Element | null =>
  typeof target === 'string'
    ? document.querySelector(target)
    : target instanceof Element
      ? target
      : null;

/** The booking page and frame options, or null (and a debug warning) for a bad `url`. */
function frameOptions(raw: CommandOptions): { page: URL; options: FrameOptions } | null {
  const page = bookingUrl(raw.url);
  if (page === null) {
    warn('`url` must be an https booking page on the app’s own site');
    return null;
  }
  const options: FrameOptions = { url: page.toString() };
  if (raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto')
    options.theme = raw.theme;
  if (raw.hideDetails === true) options.hideDetails = true;
  if (raw.prefill) options.prefill = raw.prefill;
  if (raw.redirect === 'top') options.redirect = 'top';
  return { page, options };
}

function openPopup(raw: CommandOptions): Popup | null {
  const parsed = frameOptions(raw);
  if (parsed === null) return null;
  const dialog = popup(parsed.page, parsed.options);
  lastPopup = dialog;
  cleanups.push(dialog.destroy);
  return dialog;
}

function command(name: string, raw: CommandOptions) {
  if (name === 'inline') {
    const parent = elementOf(raw.parent);
    const parsed = frameOptions(raw);
    if (parent === null) warn('`parent` must be an element or a selector');
    else if (parsed) cleanups.push(inline(parsed.page, { ...parsed.options, parent }));
  } else if (name === 'popup') {
    const dialog = openPopup(raw);
    if (dialog === null) return;
    const trigger = elementOf(raw.trigger);
    if (trigger === null) {
      dialog.open();
      return;
    }
    const click = (event: Event) => {
      event.preventDefault();
      dialog.open();
    };
    trigger.addEventListener('click', click);
    cleanups.push(() => {
      trigger.removeEventListener('click', click);
    });
  } else if (name === 'badge') {
    const dialog = openPopup(raw);
    if (dialog) cleanups.push(badge(dialog, raw));
  }
}

/** `data-scheduler-inline` / `data-scheduler-popup` elements not set up yet, with `data-*` options. */
export function scan(): void {
  const found = document.querySelectorAll(
    `[data-scheduler-inline]:not([${READY}]),[data-scheduler-popup]:not([${READY}])`,
  );
  found.forEach((element) => {
    if (!(element instanceof HTMLElement)) return;
    element.setAttribute(READY, '');
    const data = element.dataset;
    const prefill: Record<string, string> = {};
    Object.keys(data).forEach((key) => {
      const value = data[key];
      if (key.startsWith('prefill') && key.length > 7 && value !== undefined)
        prefill[key.charAt(7).toLowerCase() + key.slice(8)] = value;
    });
    const raw: CommandOptions = {
      url: data.url ?? '',
      prefill,
      hideDetails: data.hideDetails === '' || data.hideDetails === 'true',
      ...(data.redirect === 'top' ? { redirect: 'top' as const } : {}),
      ...(data.theme ? { theme: data.theme as FrameOptions['theme'] & string } : {}),
    };
    if (element.hasAttribute('data-scheduler-inline'))
      command('inline', { ...raw, parent: element });
    else command('popup', { ...raw, trigger: element });
  });
}

/** Removes every embed, listener and handler this script added. */
function destroy() {
  cleanups.reverse().forEach((cleanup) => {
    cleanup();
  });
  cleanups = [];
  lastPopup = null;
  clearHandlers();
  document.querySelectorAll(`[${READY}]`).forEach((element) => {
    element.removeAttribute(READY);
  });
}

/**
 * `Schedulr(command, ...args)` on the page: `inline`, `popup`, `badge` (options), `close`, `on` / `off`
 * (event, handler), `init` (scan the page again, for single-page apps), `destroy`, `debug`.
 */
export function Scheduler(name: unknown, ...args: unknown[]): void {
  const [first, second] = args;
  switch (name) {
    case 'on':
      if (typeof first === 'string' && typeof second === 'function') on(first, second as Handler);
      return;
    case 'off':
      if (typeof first === 'string') off(first, second as Handler | undefined);
      return;
    case 'close':
      lastPopup?.close();
      return;
    case 'init':
      scan();
      return;
    case 'destroy':
      destroy();
      return;
    case 'debug':
      debug = first === true;
      return;
    case 'inline':
    case 'popup':
    case 'badge':
      command(name, typeof first === 'object' && first !== null ? first : {});
      return;
    default:
      warn(`unknown command ${String(name)}`);
  }
}
