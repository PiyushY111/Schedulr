import type { EmailCategory } from '../types';

/** `List-Unsubscribe` / `-Post` for reminders (RFC 2369, RFC 8058 one-click). */
export function listUnsubscribeHeaders(apiUrl: string, token: string): Record<string, string> {
  const url = `${apiUrl.replace(/\/+$/, '')}/api/v1/email/unsubscribe/${encodeURIComponent(token)}`;
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

/** Gmail feedback-loop aggregation key: `<templateKey>:<category>:scheduler`. */
export const feedbackId = (templateKey: string, category: EmailCategory): string =>
  `${templateKey.replace(/:/g, '-')}:${category}:scheduler`;

/** Header-injection guard for values we did not write ourselves. */
export const singleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();
