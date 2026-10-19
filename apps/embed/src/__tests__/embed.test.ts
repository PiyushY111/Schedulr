import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Scheduler } from '../api';
import { isEmbedMessage } from '../messages';

import { APP, msg, PAGE, post, shadowRoots } from './helpers';

const frames = () => [...document.querySelectorAll('iframe')];
const inShadow = () => shadowRoots().flatMap((root) => [...root.querySelectorAll('iframe')]);

beforeEach(() => {
  document.body.innerHTML = '';
  document.body.style.overflow = '';
});

afterEach(() => {
  Scheduler('destroy');
  Scheduler('debug', false);
});

describe('the bootstrap', () => {
  it('runs commands queued before the script loaded, in order, then scans the page', async () => {
    vi.resetModules();
    document.body.innerHTML = `<div id="a"></div><div data-scheduler-inline data-url="${PAGE}"></div>`;
    const order: string[] = [];
    const stub = (...args: unknown[]) => {
      (stub.q ??= []).push(args);
    };
    stub.q = undefined as unknown[][] | undefined;
    Object.assign(window, { Schedulr: stub });
    stub('on', 'ready', () => order.push('first'));
    stub('on', 'ready', () => order.push('second'));
    stub('inline', { url: PAGE, parent: '#a' });

    await import('../index');
    const [queued] = frames();
    if (queued) post(queued, msg('ready'));

    expect(order).toEqual(['first', 'second']);
    expect(frames()).toHaveLength(2);
    expect(typeof (window as unknown as { Schedulr: unknown }).Schedulr).toBe('function');
  });
});

describe('the global name', () => {
  it('is Schedulr, so a browser’s own window.Scheduler (task scheduling API) is left alone', async () => {
    vi.resetModules();
    // Stands in for the browser's own constructor; only its identity matters here.
    const NativeScheduler = { native: true };
    Object.assign(window, { Scheduler: NativeScheduler, Schedulr: undefined });

    await import('../index');

    expect((window as unknown as { Scheduler: unknown }).Scheduler).toBe(NativeScheduler);
    expect(typeof (window as unknown as { Schedulr: unknown }).Schedulr).toBe('function');
  });
});

describe('inline', () => {
  it('auto-inits from data attributes: one iframe with the prefill, theme and host', () => {
    document.body.innerHTML = `<div data-scheduler-inline data-url="${PAGE}" data-prefill-name="Sam" data-prefill-email="sam@x.dev" data-theme="dark"></div>`;

    Scheduler('init');
    Scheduler('init');

    expect(frames()).toHaveLength(1);
    const url = new URL(frames()[0]?.src ?? '');
    expect(url.pathname).toBe('/embed/priya/intro');
    expect(url.searchParams.get('prefill_name')).toBe('Sam');
    expect(url.searchParams.get('prefill_email')).toBe('sam@x.dev');
    expect(url.searchParams.get('theme')).toBe('dark');
    expect(url.searchParams.get('embed_host')).toBe(window.location.origin);
    expect(frames()[0]?.title).toBe('Booking page');
    expect(frames()[0]?.getAttribute('loading')).toBe('lazy');
  });

  it('follows the page’s height and removes the placeholder once ready', () => {
    document.body.innerHTML = '<div id="spot"></div>';
    Scheduler('inline', { url: PAGE, parent: '#spot' });
    const [frame] = frames();
    if (!frame) throw new Error('no frame');
    expect(document.querySelector('[role="status"]')).not.toBeNull();

    post(frame, msg('ready'));
    post(frame, msg('resize', { height: 812.4 }));

    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(frame.style.height).toBe('813px');
  });

  it('refuses a non-https or foreign url, warning only in debug mode', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    document.body.innerHTML = '<div id="spot"></div>';

    Scheduler('inline', { url: 'http://app.example.com/priya/intro', parent: '#spot' });
    expect(warn).not.toHaveBeenCalled();
    Scheduler('debug', true);
    Scheduler('inline', { url: 'https://evil.example/priya/intro', parent: '#spot' });

    expect(frames()).toHaveLength(0);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('messages from the frame', () => {
  it('reach handlers only from the app origin, the embed’s own frame and the protocol', () => {
    document.body.innerHTML = '<div id="spot"></div>';
    const completed = vi.fn();
    Scheduler('on', 'booking.completed', completed);
    Scheduler('inline', { url: PAGE, parent: '#spot' });
    const [frame] = frames();
    if (!frame) throw new Error('no frame');
    const payload = {
      bookingUid: 'bk1',
      eventSlug: 'intro',
      startUtc: '2026-10-05T10:00:00Z',
      status: 'CONFIRMED',
    };

    post(frame, msg('booking.completed', { payload }), { origin: 'https://evil.example' });
    post(frame, msg('booking.completed', { payload }), { origin: APP });
    post(frame, msg('booking.completed', { payload }), { source: window });
    post(frame, { ...msg('booking.completed', { payload }), source: 'other' });
    post(frame, { ...msg('booking.completed', { payload }), v: 2 });
    post(frame, msg('booking.completed', { payload }));

    expect(completed).toHaveBeenCalledOnce();
    expect(completed).toHaveBeenCalledWith(payload);
  });

  it('stops after `off`, and a throwing handler does not break the others', () => {
    document.body.innerHTML = '<div id="spot"></div>';
    const later = vi.fn();
    const removed = vi.fn();
    Scheduler('on', 'ready', () => {
      throw new Error('host bug');
    });
    Scheduler('on', 'ready', later);
    Scheduler('on', 'ready', removed);
    Scheduler('off', 'ready', removed);
    Scheduler('inline', { url: PAGE, parent: '#spot' });
    const [frame] = frames();
    if (frame) post(frame, msg('ready'));

    expect(later).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
  });

  it.each([
    ['a resize without a height', msg('resize')],
    ['an absurd height', msg('resize', { height: 1e9 })],
    ['a completion without a payload', msg('booking.completed')],
    ['an unknown type', msg('navigate')],
    ['a string', 'ready'],
    ['null', null],
  ])('isEmbedMessage rejects %s', (_name, data) => {
    expect(isEmbedMessage(data)).toBe(false);
  });
});

describe('popup', () => {
  function setup() {
    document.body.innerHTML = `<button id="book">Book</button><a href="#">after</a>`;
    Scheduler('popup', { url: PAGE, trigger: '#book' });
    const trigger = document.getElementById('book') as HTMLButtonElement;
    return { trigger };
  }
  const dialog = () => shadowRoots()[0]?.querySelector('[role="dialog"]') ?? null;
  const backdrop = () => shadowRoots()[0]?.querySelector('.backdrop') as HTMLElement | null;
  const key = (init: KeyboardEventInit) => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  };

  it('creates nothing until the trigger is clicked, then a modal dialog in a shadow root', () => {
    const { trigger } = setup();
    expect(inShadow()).toHaveLength(0);

    trigger.focus();
    trigger.click();

    expect(dialog()?.getAttribute('aria-modal')).toBe('true');
    expect(inShadow()).toHaveLength(1);
    expect(document.body.style.overflow).toBe('hidden');
    expect(shadowRoots()[0]?.activeElement?.getAttribute('aria-label')).toBe('Close');
  });

  it('Esc closes, focus returns to the trigger, scrolling comes back, and close is announced', () => {
    const { trigger } = setup();
    const closed = vi.fn();
    Scheduler('on', 'close', closed);
    trigger.focus();
    trigger.click();

    key({ key: 'Escape' });

    expect(backdrop()?.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('');
    expect(closed).toHaveBeenCalledOnce();
  });

  it('keeps Tab inside the dialog', () => {
    const { trigger } = setup();
    trigger.click();
    const root = shadowRoots()[0];
    const [frame] = inShadow();

    key({ key: 'Tab' });
    expect(root?.activeElement).toBe(frame);
    key({ key: 'Tab' });
    expect(root?.activeElement?.getAttribute('aria-label')).toBe('Close');
    key({ key: 'Tab', shiftKey: true });
    expect(root?.activeElement).toBe(frame);
  });

  it('reuses the iframe when opened again, and closes on a backdrop click', () => {
    const { trigger } = setup();
    trigger.click();
    backdrop()?.click();
    expect(backdrop()?.hidden).toBe(true);

    trigger.click();

    expect(backdrop()?.hidden).toBe(false);
    expect(inShadow()).toHaveLength(1);
  });

  it('auto-inits a data-scheduler-popup button as the trigger', () => {
    document.body.innerHTML = `<button data-scheduler-popup data-url="${PAGE}">Book</button>`;
    Scheduler('init');

    document.querySelector('button')?.click();

    expect(dialog()).not.toBeNull();
  });

  it('opens at once without a trigger, and `close` closes it', () => {
    Scheduler('popup', { url: PAGE });
    expect(backdrop()?.hidden).toBe(false);

    Scheduler('close');

    expect(backdrop()?.hidden).toBe(true);
  });
});

describe('badge', () => {
  it('renders in a shadow root with the given text, colour and side, and opens the popup', () => {
    Scheduler('badge', {
      url: PAGE,
      text: 'Book a call',
      color: '#4f46e5',
      position: 'bottom-left',
    });
    const button = shadowRoots()[0]?.querySelector('button');

    expect(button?.textContent).toBe('Book a call');
    expect(button?.className).toContain('left');
    expect(button?.style.background).toMatch(/79, 70, 229|#4f46e5/);
    expect(inShadow()).toHaveLength(0);

    button?.click();

    expect(shadowRoots().some((root) => root.querySelector('[role="dialog"]') !== null)).toBe(true);
  });

  it('ignores a colour that is not a hex value', () => {
    Scheduler('badge', { url: PAGE, color: 'red;background:url(x)' });

    expect(shadowRoots()[0]?.querySelector('button')?.style.background).toMatch(
      /37, 99, 235|#2563eb/,
    );
  });
});

describe('destroy', () => {
  it('removes every node and listener this script added', () => {
    document.body.innerHTML = `<div id="spot"></div><button id="book">Book</button>`;
    const handler = vi.fn();
    Scheduler('on', 'ready', handler);
    Scheduler('inline', { url: PAGE, parent: '#spot' });
    Scheduler('popup', { url: PAGE, trigger: '#book' });
    Scheduler('badge', { url: PAGE });
    const [frame] = frames();

    Scheduler('destroy');
    document.getElementById('book')?.click();
    if (frame) post(frame, msg('ready'));

    expect(frames()).toHaveLength(0);
    expect(document.querySelectorAll('[data-scheduler-embed]')).toHaveLength(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('lets `init` set the page up again afterwards', () => {
    document.body.innerHTML = `<div data-scheduler-inline data-url="${PAGE}"></div>`;
    Scheduler('init');
    Scheduler('destroy');

    Scheduler('init');

    expect(frames()).toHaveLength(1);
    expect(APP).toBe('https://app.example.com');
  });
});
