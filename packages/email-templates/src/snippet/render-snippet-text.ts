import { describeDuration } from '../format';

import { assertHttpUrl, slotParts } from './format-slot';
import type { SnippetEmail } from './format-slot';

/** The plain-text alternative: `• Wed 14 Oct, 10:30–11:00 IST — https://…/q/…` per time. */
export function renderSnippetText(email: SnippetEmail): string {
  const lines = email.slots.map((slot) => {
    const { day, time, zone } = slotParts(slot, email.timeZone);
    return `• ${day}, ${time} ${zone} — ${assertHttpUrl(slot.url)}`;
  });
  return [
    `Pick a time for ${email.eventTitle} (${describeDuration(email.durationMin)}):`,
    ...lines,
    `Times in ${email.timeZone}.`,
    '',
    `Or see all times: ${assertHttpUrl(email.eventUrl)}`,
  ].join('\n');
}
