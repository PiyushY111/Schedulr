import * as React from 'react';

/** A private page (its URL is a secret) stays out of search results while it is open. */
export function useNoIndex(): void {
  React.useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);
}
