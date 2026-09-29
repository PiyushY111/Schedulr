import { Outlet } from 'react-router-dom';

import { Toaster } from '@scheduler/ui';

export function RootLayout() {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground antialiased selection:bg-primary selection:text-primary-foreground">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <div className="flex-1 flex flex-col">
        <Outlet />
      </div>
      <Toaster position="bottom-right" />
    </div>
  );
}
