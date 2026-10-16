import { describeDuration } from '../format';

import { assertHttpUrl, snippetSlotLabel } from './format-slot';
import type { SnippetEmail } from './format-slot';

/**
 * Email-safe HTML for pasting into any mail client (Gmail, Outlook web and desktop): tables,
 * inline styles only; no `<style>`, classes, scripts, images, fonts or external CSS. Each time is
 * a "bulletproof" button: a link padded inside a `bgcolor` cell, which Outlook's Word engine
 * paints even where it ignores the link's own background.
 */

const FONT = 'font-family:Arial,Helvetica,sans-serif';
const BRAND = '#2563eb';
const TEXT = '#1f2937';
const MUTED = '#6b7280';

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text and attribute values alike (attributes are always double-quoted here). */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

const href = (url: string) => escapeHtml(assertHttpUrl(url));

function button(label: string, url: string): string {
  return (
    `<tr><td style="padding:0 0 8px 0">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td bgcolor="${BRAND}" style="border-radius:6px;background:${BRAND}">` +
    `<a href="${href(url)}" target="_blank" style="display:inline-block;padding:10px 16px;` +
    `background:${BRAND};color:#ffffff;text-decoration:none;border-radius:6px;${FONT};` +
    `font-size:14px;font-weight:bold;line-height:20px">${escapeHtml(label)}</a>` +
    `</td></tr></table></td></tr>`
  );
}

export function renderSnippetHtml(email: SnippetEmail): string {
  const heading =
    `Pick a time for <strong>${escapeHtml(email.eventTitle)}</strong> ` +
    `(${escapeHtml(describeDuration(email.durationMin))})`;
  const buttons = email.slots
    .map((slot) => button(snippetSlotLabel(slot, email.timeZone), slot.url))
    .join('');
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ` +
    `style="border-collapse:collapse;${FONT};color:${TEXT}">` +
    `<tr><td style="padding:0 0 12px 0;${FONT};font-size:15px;line-height:22px;color:${TEXT}">` +
    `${heading}</td></tr>` +
    buttons +
    `<tr><td style="padding:2px 0 0 0;${FONT};font-size:12px;line-height:18px;color:${MUTED}">` +
    `Times in ${escapeHtml(email.timeZone)}</td></tr>` +
    `<tr><td style="padding:12px 0 0 0;${FONT};font-size:13px;line-height:20px;color:${TEXT}">` +
    `Or see all times: <a href="${href(email.eventUrl)}" target="_blank" ` +
    `style="color:${BRAND};text-decoration:underline">${escapeHtml(email.eventUrl)}</a>` +
    `</td></tr></table>`
  );
}
