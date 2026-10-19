import { embedHostOf } from '@scheduler/shared';

export type EmbedTheme = 'light' | 'dark' | 'auto';

/** What the embed script put on the frame URL (read once, when the frame loads). */
export interface EmbedParams {
  theme: EmbedTheme;
  hideDetails: boolean;
  /** The host page's origin; null = no messages are sent at all. */
  host: string | null;
  /** The host page asked to follow the event's redirect in the top window after booking. */
  redirectTop: boolean;
}

const THEMES: readonly string[] = ['light', 'dark', 'auto'];

export function embedParamsOf(params: URLSearchParams): EmbedParams {
  const theme = params.get('theme') ?? 'auto';
  return {
    theme: THEMES.includes(theme) ? (theme as EmbedTheme) : 'auto',
    hideDetails: params.get('hide_details') === '1',
    host: embedHostOf(params.get('embed_host')),
    redirectTop: params.get('redirect') === 'top',
  };
}

const PREFILL = 'prefill_';

/**
 * `prefill_name=…&prefill_a1=…` → `name=…&a1=…`: the booking form's own prefill keys (Phase 6
 * `parsePrefill`, which validates them against the form). Null when there is nothing to rename.
 */
export function withPrefillRenamed(params: URLSearchParams): URLSearchParams | null {
  const keys = [...params.keys()].filter((key) => key.startsWith(PREFILL));
  if (keys.length === 0) return null;
  const next = new URLSearchParams();
  params.forEach((value, key) => {
    next.append(key.startsWith(PREFILL) ? key.slice(PREFILL.length) : key, value);
  });
  return next;
}
