import * as React from 'react';

import { BOOKING_TURNSTILE_ACTION } from '@scheduler/shared';

import { loadTurnstile } from '../lib/turnstile.ts';
import type { TurnstileApi } from '../lib/turnstile.ts';

interface TurnstileWidgetProps {
  siteKey: string;
  /** Echoed back by siteverify (the event slug: helps when reading Turnstile analytics). */
  cData: string;
  /** Change it to reset the widget, e.g. after a failed submit spent the token. */
  resetKey: number;
  /** The solved token, or null when there is none (expired, failed, reset). */
  onToken: (token: string | null) => void;
}

type Status = 'loading' | 'ready' | 'solved' | 'failed';

/**
 * Cloudflare Turnstile in managed mode (Phase 8 M2): usually invisible work, an interactive
 * check only when Cloudflare is unsure. Tokens expire after 300 s; the widget refreshes them.
 */
export function TurnstileWidget({ siteKey, cData, resetKey, onToken }: TurnstileWidgetProps) {
  const container = React.useRef<HTMLDivElement>(null);
  const widget = React.useRef<{ api: TurnstileApi; id: string }>(undefined);
  const [status, setStatus] = React.useState<Status>('loading');
  const tokenHandler = React.useRef(onToken);
  React.useEffect(() => {
    tokenHandler.current = onToken;
  }, [onToken]);

  React.useEffect(() => {
    let cancelled = false;
    loadTurnstile().then(
      (api) => {
        if (cancelled || container.current === null) return;
        const id = api.render(container.current, {
          sitekey: siteKey,
          action: BOOKING_TURNSTILE_ACTION,
          cData,
          size: 'flexible',
          'refresh-expired': 'auto',
          callback: (token) => {
            setStatus('solved');
            tokenHandler.current(token);
          },
          'expired-callback': () => {
            setStatus('ready');
            tokenHandler.current(null);
          },
          'error-callback': () => {
            setStatus('failed');
            tokenHandler.current(null);
          },
        });
        if (id !== undefined) widget.current = { api, id };
        setStatus('ready');
      },
      () => {
        if (!cancelled) setStatus('failed');
      },
    );
    return () => {
      cancelled = true;
      if (widget.current !== undefined) widget.current.api.remove(widget.current.id);
      widget.current = undefined;
    };
  }, [siteKey, cData]);

  const firstRender = React.useRef(true);
  React.useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (widget.current === undefined) return;
    widget.current.api.reset(widget.current.id);
    setStatus('ready');
    tokenHandler.current(null);
  }, [resetKey]);

  return (
    <div role="group" aria-label="Security check" className="space-y-1">
      <div ref={container} />
      {status === 'failed' && (
        <p className="text-sm text-destructive" role="alert">
          The security check could not load. Check your connection and reload the page.
        </p>
      )}
      {(status === 'loading' || status === 'ready') && (
        <p className="text-sm text-muted-foreground">
          Completing a quick security check before you can book…
        </p>
      )}
    </div>
  );
}
