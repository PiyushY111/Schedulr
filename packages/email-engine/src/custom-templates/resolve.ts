/** A stored override as resolution needs it (Prisma-free: the caller loads the rows). */
export interface StoredTemplate {
  id: string;
  subject: string;
  body: string;
  /** Epoch ms; recorded with each send so the exact version is traceable. */
  updatedAt: number;
}

/** The two rows that can apply to one booking email, fetched together by the caller. */
export interface TemplateCandidates {
  /** The booking's event type's own template for this trigger and audience. */
  event: StoredTemplate | null;
  /** The owner's global template for this trigger and audience. */
  global: StoredTemplate | null;
}

export type Resolution =
  { source: 'event' | 'global'; template: StoredTemplate } | { source: 'default' };

/** Phase 10 M2 order: event-specific → global → the built-in React Email template. */
export function resolveTemplate({ event, global }: TemplateCandidates): Resolution {
  if (event !== null) return { source: 'event', template: event };
  if (global !== null) return { source: 'global', template: global };
  return { source: 'default' };
}
