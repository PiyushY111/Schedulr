const DEFAULT_NEXT = '/app';
const APP_PATH = /^\/app(?:[/?#]|$)/;

/** Only same-origin paths inside the owner app; anything else (`//evil.com`, `/auth`…) → `/app`. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !APP_PATH.test(next) || next.includes('//') || next.includes('\\'))
    return DEFAULT_NEXT;
  return next;
}
