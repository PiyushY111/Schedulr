/** Shadow-root CSS for the popup and the badge (the host page's CSS cannot reach in or out). */
export const STYLES = `
:host{all:initial}
*{box-sizing:border-box}
[hidden]{display:none!important}
.backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55);padding:16px}
.dialog{position:relative;width:100%;max-width:1000px;height:min(90vh,760px);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.3)}
.dialog iframe{height:100%}
.close{position:absolute;top:8px;right:8px;width:36px;height:36px;border:0;border-radius:18px;background:#fff;color:#0f172a;font:24px/36px system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25)}
.close:focus-visible,.badge:focus-visible{outline:3px solid #2563eb;outline-offset:2px}
.badge{position:fixed;bottom:20px;z-index:2147483646;border:0;border-radius:999px;padding:12px 20px;color:#fff;font:600 15px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25);transition:transform .15s}
.badge:hover{transform:translateY(-2px)}
.right{right:20px}.left{left:20px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

/** A shadow root holding the shared styles, under a new host element appended to `<body>`. */
export function shadowHost(): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('div');
  host.setAttribute('data-scheduler-embed', '');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLES;
  root.appendChild(style);
  document.body.appendChild(host);
  return { host, root };
}
