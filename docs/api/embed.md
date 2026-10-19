# Embedding booking pages

Phase 12 M3. One script (under 10 KB gzipped, no dependencies) puts a booking page on any website in
three ways: **inline**, **popup**, or a **floating badge** that opens the popup.

## Add it to a page

```html
<script>
  window.Schedulr =
    window.Schedulr ||
    function () {
      (Schedulr.q = Schedulr.q || []).push(arguments);
    };
</script>
<script async src="https://APP/embed/v1/embed.js"></script>
```

The first script queues commands until the real one arrives, so `Schedulr(...)` calls can come
before it loads. The global is `Schedulr`: browsers already define `window.Scheduler` (the task
scheduling API), so that name cannot be used.

### Inline

```html
<div data-scheduler-inline data-url="https://APP/priya/intro" data-prefill-name="Sam"></div>
```

or `Schedulr('inline', { url, parent: '#where' })`. The frame fills the container's width and grows
to the page's height.

### Popup

```html
<button data-scheduler-popup data-url="https://APP/priya/intro">Book a call</button>
```

or `Schedulr('popup', { url, trigger: '#book-btn' })` (no `trigger`: it opens at once). Esc, the
close button and the backdrop close it; focus stays inside and returns to the button.

### Floating badge

```js
Schedulr('badge', { url, text: 'Book a call', color: '#4f46e5', position: 'bottom-right' });
```

## Options

| Option                      | Data attribute       | Meaning                                                        |
| --------------------------- | -------------------- | -------------------------------------------------------------- |
| `url`                       | `data-url`           | The event's booking page. Must be https on the app's own site. |
| `theme`                     | `data-theme`         | `light`, `dark` or `auto`.                                     |
| `hideDetails`               | `data-hide-details`  | Hide the event details column.                                 |
| `prefill`                   | `data-prefill-<key>` | `name`, `email`, or a question id.                             |
| `parent`                    | (the element)        | Inline: where the frame goes.                                  |
| `trigger`                   | (the element)        | Popup: what opens it.                                          |
| `text`, `color`, `position` | —                    | Badge only. `color` is a hex value.                            |

`utm_*` parameters on `url` are passed through.

## Commands and events

- `Schedulr('on' | 'off', event, handler)` — `ready`, `resize` (`{ height }`), `booking.completed`
  (`{ bookingUid, eventSlug, startUtc, status }`, no personal data), `close`.
- `Schedulr('close')` closes the open popup; `Schedulr('init')` sets up elements added later
  (single-page apps); `Schedulr('destroy')` removes everything; `Schedulr('debug', true)` logs
  rejected options to the console.

## Content Security Policy on the host page

If the host site has a CSP, it needs:

```
script-src https://APP;
frame-src https://embed.APP;
```

The frames load from the **embed site** (`https://embed.APP`, M4): the only site whose pages may be
framed (its CSP says `frame-ancestors https:`; the main site says `'none'`). Messages from the frame
are accepted only from that origin and only from the frames this script created. The framed pages
work without third-party cookies. Add `?embed=1` to any booking link to open its embed page.

## Building

```bash
EMBED_APP_ORIGIN=https://APP EMBED_FRAME_ORIGIN=https://embed.APP pnpm --filter @scheduler/embed build
pnpm --filter @scheduler/embed size   # fails over 10 KB min+gzip
```

Output: `apps/embed/dist/embed.js` (short cache) and `dist/v1/embed.js` (long cache). The deploy
(M6) serves both under `https://APP/embed/`. Once published, `/embed/v1/embed.js` stays forever:
other people's sites keep loading it. A breaking change ships as `v2/`.

## Tests

`apps/embed` unit tests (jsdom) cover the modes, the queue and the message checks;
`e2e/embed.spec.ts` loads `e2e/fixtures/plain-embed.html` from another site than the app and books
inline, drives the popup by keyboard, and checks it on a 360 px phone.
