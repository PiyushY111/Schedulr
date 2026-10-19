/**
 * Keeps Tab and Shift+Tab inside `items` (the popup's close button and its iframe): focus moves
 * to the next (or previous) one and wraps around, whatever the host page has around the dialog.
 */
export function trapFocus(
  event: KeyboardEvent,
  items: readonly HTMLElement[],
  active: Element | null,
) {
  if (event.key !== 'Tab' || items.length === 0) return;
  event.preventDefault();
  const index = active === null ? -1 : items.indexOf(active as HTMLElement);
  const step = event.shiftKey ? -1 : 1;
  const next = index === -1 ? (event.shiftKey ? items.length - 1 : 0) : index + step;
  items[(next + items.length) % items.length]?.focus();
}
