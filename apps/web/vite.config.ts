import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiPort = process.env.API_PORT ?? '3100';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Phase 8 M0: no inline script may be emitted (the CSP has no 'unsafe-inline'); modern
  // browsers all support <link rel="modulepreload">, so the polyfill is not needed.
  build: {
    modulePreload: { polyfill: false },
    // Fonts always ship as files: the CSP's font-src is 'self' only, so a small font subset
    // inlined as a data: URL would be blocked.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
