import * as React from 'react';

import type { BookingCompleted } from '@scheduler/shared';

/** Phase 12 M4: a booking page running inside an embed (`/embed/...`). */
export interface EmbedContextValue {
  hideDetails: boolean;
  /** Follow the event's redirect in the top window (the host opted in). */
  redirectTop: boolean;
  /** Tells the host page a booking was made (nothing when the host is unknown). */
  completed: (payload: BookingCompleted) => void;
}

export const EmbedContext = React.createContext<EmbedContextValue | null>(null);

/** Null outside an embed. */
export const useEmbed = (): EmbedContextValue | null => React.useContext(EmbedContext);

/** Where the booking flow's pages are: under `/embed` inside an embed, at the root otherwise. */
export function useBookingPaths() {
  const prefix = useEmbed() === null ? '' : '/embed';
  return {
    event: (username: string, slug: string) => `${prefix}/${username}/${slug}`,
    book: (username: string, slug: string) => `${prefix}/${username}/${slug}/book`,
    /** Phase 13 M6: joining the waitlist of a full time or day. */
    waitlist: (username: string, slug: string) => `${prefix}/${username}/${slug}/waitlist`,
    confirmed: (uid: string) => `${prefix}/booking/${encodeURIComponent(uid)}/confirmed`,
  };
}
