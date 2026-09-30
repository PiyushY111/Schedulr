/** Full navigation to another site (the owner's redirect URL). A module so tests can mock it. */
export function leavePage(url: string): void {
  window.location.assign(url);
}
