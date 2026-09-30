import { copyFile } from 'node:fs/promises';

import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript source, so bundle them; keep real npm deps external.
  noExternal: [/^@scheduler\//],
  // Bundled CommonJS deps of workspace packages (e.g. `pg` via @prisma/adapter-pg) call require();
  // ESM output has no require, so provide one.
  // Data files read at runtime via `new URL('./<file>', import.meta.url)`; the bundle is flat.
  onSuccess: async () => {
    await copyFile('src/lib/common-passwords.txt', 'dist/common-passwords.txt');
  },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
