import { QueryClientProvider } from '@tanstack/react-query';
import type * as React from 'react';

import { queryClient } from '../lib/query-client.ts';
import { ThemeProvider } from '../lib/theme.tsx';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider defaultTheme="system" storageKey="scheduler-theme">
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ThemeProvider>
  );
}
