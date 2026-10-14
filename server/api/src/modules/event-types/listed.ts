/**
 * Live and not hidden: every owner-facing event-type read and write. Hidden types (Phase 11 D1)
 * belong to their one-off meeting or poll and are managed only through it.
 */
export const LISTED = { deletedAt: null, visibility: { not: 'HIDDEN' } } as const;
