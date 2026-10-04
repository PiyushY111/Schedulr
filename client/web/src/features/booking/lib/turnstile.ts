/**
 * Cloudflare Turnstile's browser API (explicit rendering), typed for the parts we use.
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
 */
export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  cData?: string;
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
  'refresh-expired'?: 'auto' | 'manual' | 'never';
  size?: 'normal' | 'flexible' | 'compact';
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let loading: Promise<TurnstileApi> | undefined;

/**
 * Loads the Turnstile script once. It is inserted by our own (nonced) bundle, so the CSP's
 * `'strict-dynamic'` allows it without a nonce of its own.
 */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile !== undefined) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.turnstile === undefined) reject(new Error('Turnstile did not load'));
      else resolve(window.turnstile);
    };
    script.onerror = () => {
      loading = undefined;
      reject(new Error('Turnstile could not be loaded'));
    };
    document.head.append(script);
  });
  return loading;
}
