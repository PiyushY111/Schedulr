#!/usr/bin/env node
/**
 * Render free web service entrypoint (go-live plan, 2026-10-16). One free service runs all three
 * runtimes: Render offers no free background workers. This script:
 *   1. applies pending migrations with the Prisma CLI directly (free services have no pre-deploy
 *      command; going through pnpm made Corepack download pnpm on every boot);
 *   2. starts the API first, so Render sees its port quickly, then the worker and the mailer a
 *      few seconds apart: the instance has about 0.1 CPU, and three cold starts at once starve
 *      each other;
 *   3. restarts a crashed worker or mailer with a back-off, and stops everything only when the
 *      API exits or a background process keeps crashing, so Render restarts the whole service.
 * The apps stay separate processes: apps never import each other (dependency-cruiser rule).
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STOP_GRACE_MS = 20_000;
/** Gap between starting one process and the next. */
const STAGGER_MS = 8_000;
/** A background process may crash this often within the window before the service gives up. */
const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 10 * 60_000;
const RESTART_DELAY_MS = 5_000;

const heapMb = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

// Heap caps leave room for each process's native memory inside the instance's 512 MB.
const APPS = [
  { name: 'api', dir: 'apps/api', entry: 'dist/server.js', heap: heapMb('API_HEAP_MB', 160) },
  {
    name: 'worker',
    dir: 'apps/worker',
    entry: 'dist/main.js',
    heap: heapMb('WORKER_HEAP_MB', 112),
  },
  {
    name: 'mailer',
    dir: 'apps/mailer',
    entry: 'dist/main.js',
    heap: heapMb('MAILER_HEAP_MB', 80),
  },
];

const log = (message) => process.stdout.write(`[render-start] ${message}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function migrate() {
  log('applying database migrations');
  const result = spawnSync(`${ROOT}/packages/db/node_modules/.bin/prisma`, ['migrate', 'deploy'], {
    cwd: `${ROOT}/packages/db`,
    stdio: 'inherit',
    // Neon: migrations need the direct (unpooled) URL; the apps may use the pooled one.
    env: {
      ...process.env,
      DATABASE_URL: process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL,
    },
  });
  if (result.status !== 0) {
    log(`migrations failed (exit ${String(result.status)}); not starting`);
    process.exit(1);
  }
}

let stopping = false;
const children = new Map();
const crashes = new Map(APPS.map(({ name }) => [name, []]));

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  const alive = [...children.values()].filter((child) => child.exitCode === null);
  for (const child of alive) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of alive) if (child.exitCode === null) child.kill('SIGKILL');
    process.exit(code);
  }, STOP_GRACE_MS).unref();
  Promise.all(alive.map((child) => new Promise((resolve) => child.once('exit', resolve)))).then(
    () => process.exit(code),
  );
}

/** True while the process has crashed fewer than MAX_RESTARTS times in the window. */
function mayRestart(name) {
  const now = Date.now();
  const recent = (crashes.get(name) ?? []).filter((at) => now - at < RESTART_WINDOW_MS);
  recent.push(now);
  crashes.set(name, recent);
  return recent.length <= MAX_RESTARTS;
}

function start(app) {
  const { name, dir, entry, heap } = app;
  const child = spawn(process.execPath, [`--max-old-space-size=${String(heap)}`, entry], {
    cwd: `${ROOT}/${dir}`,
    stdio: 'inherit',
    // Render gives the public port as PORT; the API reads API_PORT.
    env: name === 'api' ? { ...process.env, API_PORT: process.env.PORT ?? '3100' } : process.env,
  });
  children.set(name, child);
  log(`started ${name} (pid ${String(child.pid)}, heap ${String(heap)} MB)`);

  child.once('exit', (code, signal) => {
    if (stopping) return;
    const how = signal ?? `code ${String(code)}`;
    if (name === 'api') {
      log(`api exited (${how}); stopping the others`);
      stopAll(1);
      return;
    }
    if (!mayRestart(name)) {
      log(`${name} exited (${how}) ${String(MAX_RESTARTS)} times in 10 minutes; stopping`);
      stopAll(1);
      return;
    }
    log(`${name} exited (${how}); restarting in ${String(RESTART_DELAY_MS / 1000)} s`);
    setTimeout(() => {
      if (!stopping) start(app);
    }, RESTART_DELAY_MS).unref();
  });
}

process.once('SIGTERM', () => stopAll(0));
process.once('SIGINT', () => stopAll(0));

migrate();
for (const [index, app] of APPS.entries()) {
  if (index > 0) await sleep(STAGGER_MS);
  if (stopping) break;
  start(app);
}
