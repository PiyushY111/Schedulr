import * as React from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';

import { EmbedContext } from '../../features/embed/embed-context.ts';
import type { EmbedContextValue } from '../../features/embed/embed-context.ts';
import { embedParamsOf, withPrefillRenamed } from '../../features/embed/embed-params.ts';
import type { EmbedTheme } from '../../features/embed/embed-params.ts';
import { useEmbedBridge } from '../../features/embed/use-embed-bridge.ts';
import '../../app/styles/app-theme.css';

/** The host page's theme choice, applied to this document only (nothing is stored). */
function useEmbedTheme(theme: EmbedTheme) {
  React.useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      root.classList.toggle('dark', theme === 'dark' || (theme === 'auto' && media.matches));
    };
    apply();
    if (theme !== 'auto') return;
    media.addEventListener('change', apply);
    return () => {
      media.removeEventListener('change', apply);
    };
  }, [theme]);
}

/**
 * `/embed/...` (Phase 12 M4): the booking flow without the app's chrome, header or footer, for an
 * iframe on another site. The frame URL's options are read once, when it loads; `prefill_*`
 * become the form's own prefill keys.
 */
export function EmbedLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { username, eventSlug } = useParams();
  const [params] = React.useState(() => embedParamsOf(new URLSearchParams(location.search)));
  const root = React.useRef<HTMLElement>(null);
  useEmbedTheme(params.theme);

  const restart = React.useCallback(() => {
    if (username !== undefined && eventSlug !== undefined)
      void navigate(`/embed/${username}/${eventSlug}`, { replace: true });
  }, [navigate, username, eventSlug]);
  const { completed } = useEmbedBridge(params.host, root, restart);
  const value = React.useMemo<EmbedContextValue>(
    () => ({ hideDetails: params.hideDetails, redirectTop: params.redirectTop, completed }),
    [params, completed],
  );

  const renamed = withPrefillRenamed(new URLSearchParams(location.search));
  if (renamed !== null)
    return <Navigate to={`${location.pathname}?${renamed.toString()}`} replace />;

  return (
    <EmbedContext.Provider value={value}>
      <main ref={root} id="main" className="guest-shell bg-background p-3 text-foreground sm:p-4">
        <Outlet />
      </main>
    </EmbedContext.Provider>
  );
}
