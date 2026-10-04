import { defineConfig } from 'tsup';

export default defineConfig({
  // cli: the domain:* and send-samples commands, runnable inside the mailer image (M8/M9).
  entry: { main: 'src/main.ts', cli: 'src/cli/index.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript source, so bundle them; keep real npm deps external.
  noExternal: [/^@scheduler\//],
  // Bundled CommonJS deps of workspace packages (e.g. `pg` via @prisma/adapter-pg) call require();
  // ESM output has no require, so provide one.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
