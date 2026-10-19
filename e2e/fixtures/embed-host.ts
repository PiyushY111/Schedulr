import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';

import { E2E, EMBED_BUILD_DIR, WEB_URL } from '../env.ts';

const PAGE = new URL('./plain-embed.html', import.meta.url);

/**
 * Phase 12 M6: a stand-in for someone else's website. It serves the plain fixture page (pointed at
 * this stack's booking page `eventPath`, e.g. `priya/intro`) and the embed script built by global
 * setup, from `127.0.0.1` — another site than the app on `localhost`.
 */
export async function startEmbedHost(eventPath: string): Promise<Server> {
  const page = readFileSync(PAGE, 'utf8')
    .replaceAll('__APP_ORIGIN__', WEB_URL)
    .replaceAll('__EVENT_PATH__', eventPath);
  const script = readFileSync(new URL('./embed.js', EMBED_BUILD_DIR));
  const server = createServer((req, res) => {
    if (req.url === '/embed.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(script);
    } else if (req.url === '/' || req.url?.startsWith('/?') === true) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(Number(E2E.embedHostPort), '127.0.0.1', resolve),
  );
  return server;
}

export function stopEmbedHost(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
