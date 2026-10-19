import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

/** The web app the embeds load (EMBED_APP_ORIGIN at build time; the local app in development). */
const appOrigin = process.env.EMBED_APP_ORIGIN ?? 'http://localhost:5173';
/**
 * M4: where the framed booking pages live — a separate static site whose only job is to be
 * framable (EMBED_FRAME_ORIGIN); the app's own origin when unset (local development).
 */
const frameOrigin = process.env.EMBED_FRAME_ORIGIN ?? appOrigin;
const dist = fileURLToPath(new URL('./dist', import.meta.url));
/** Built elsewhere when `--outDir` is given (the E2E suite builds its own copy). */
let outDir = dist;

/**
 * Phase 12 M3: one dependency-free IIFE (`dist/embed.js`) plus its versioned copy
 * (`dist/v1/embed.js`, served with long cache headers; the unversioned path gets a short one).
 */
export default defineConfig({
  define: {
    __APP_ORIGIN__: JSON.stringify(new URL(appOrigin).origin),
    __FRAME_ORIGIN__: JSON.stringify(new URL(frameOrigin).origin),
  },
  build: {
    target: 'es2019',
    outDir: dist,
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
      formats: ['iife'],
      name: 'SchedulerEmbed',
      fileName: () => 'embed.js',
    },
  },
  plugins: [
    {
      name: 'versioned-copy',
      configResolved(config) {
        outDir = config.build.outDir;
      },
      closeBundle() {
        mkdirSync(`${outDir}/v1`, { recursive: true });
        copyFileSync(`${outDir}/embed.js`, `${outDir}/v1/embed.js`);
      },
    },
  ],
});
