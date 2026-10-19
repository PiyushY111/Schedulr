// Phase 12 M3 (D3): the embed script stays at or under 10 KB minified + gzip.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 10 * 1024;
const file = new URL('../dist/embed.js', import.meta.url);
const size = gzipSync(readFileSync(file), { level: 9 }).length;
const line = `embed.js: ${(size / 1024).toFixed(2)} KB min+gzip (budget ${String(BUDGET_BYTES / 1024)} KB)`;
if (size > BUDGET_BYTES) {
  process.stderr.write(`${line} — over budget\n`);
  process.exit(1);
}
process.stdout.write(`${line}\n`);
