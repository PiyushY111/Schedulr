import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { clearLinkToken, peekLinkToken } from './pending-link-token.ts';

/**
 * Reads `?token=` once, then drops it from the address bar (a replace navigation), so the
 * token does not stay in history or leak through the Referer header. Falls back to a token
 * parked while the visitor signed in (see pending-link-token.ts).
 */
export function useLinkToken(): string | null {
  const [search] = useSearchParams();
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => search.get('token') ?? peekLinkToken(pathname));

  useEffect(() => {
    if (token !== null) clearLinkToken(); // committed: the parked copy is no longer needed
  }, [token]);

  useEffect(() => {
    if (!search.has('token')) return;
    const rest = new URLSearchParams(search);
    rest.delete('token');
    const query = rest.toString();
    void navigate({ pathname, search: query ? `?${query}` : '', hash }, { replace: true });
  }, [search, pathname, hash, navigate]);

  return token;
}
