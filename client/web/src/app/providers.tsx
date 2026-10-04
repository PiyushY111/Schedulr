import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type * as React from 'react';

import { ReauthProvider } from '../features/auth/components/reauth-dialog.tsx';
import { queryClient as appQueryClient } from '../lib/query-client.ts';
import { ThemeProvider } from '../lib/theme.tsx';

interface ProvidersProps {
  children: React.ReactNode;
  /** Tests pass their own client so no cache is shared between them. */
  queryClient?: QueryClient;
}

export function Providers({ children, queryClient = appQueryClient }: ProvidersProps) {
  return (
    <ThemeProvider defaultTheme="system" storageKey="scheduler-theme">
      <QueryClientProvider client={queryClient}>
        <ReauthProvider>{children}</ReauthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
