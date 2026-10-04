import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiPort = process.env.API_PORT ?? '3100';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Phase 8 M0: no inline script may be emitted (the CSP has no 'unsafe-inline'); modern
  // browsers all support <link rel="modulepreload">, so the polyfill is not needed.
  build: { modulePreload: { polyfill: false } },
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
