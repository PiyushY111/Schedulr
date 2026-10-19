/** Full navigation to another site (the owner's redirect URL). A module so tests can mock it. */
export function leavePage(url: string): void {
  window.location.assign(url);
}

/**
 * Phase 12 M4: the same, for the window an embed sits in (the host page opted in). Browsers may
 * refuse a cross-origin frame this; then false, and the confirmation shows in the frame instead.
 */
export function leaveTopPage(url: string): boolean {
  try {
    if (window.top === null) return false;
    window.top.location.href = url;
    return true;
  } catch {
    return false;
  }
}
