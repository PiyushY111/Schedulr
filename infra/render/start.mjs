#!/usr/bin/env node
/**
 * Render free web service entrypoint (go-live plan, 2026-10-16). One free service runs all three
 * runtimes: Render offers no free background workers. This script:
 *   1. applies pending migrations (free services have no pre-deploy command);
 *   2. starts the API (on Render's $PORT), the worker and the mailer as child processes, each
 *      with a heap cap so the three fit in the instance's 512 MB;
 *   3. stops everything if any one exits, so Render restarts the whole service.
 * The apps stay separate processes: apps never import each other (dependency-cruiser rule).
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STOP_GRACE_MS = 20_000;

const heapMb = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const APPS = [
  { name: 'api', dir: 'apps/api', entry: 'dist/server.js', heap: heapMb('API_HEAP_MB', 176) },
  {
    name: 'worker',
    dir: 'apps/worker',
    entry: 'dist/main.js',
    heap: heapMb('WORKER_HEAP_MB', 128),
  },
  {
    name: 'mailer',
    dir: 'apps/mailer',
    entry: 'dist/main.js',
    heap: heapMb('MAILER_HEAP_MB', 96),
  },
];

const log = (message) => process.stdout.write(`[render-start] ${message}\n`);

function migrate() {
  log('applying database migrations');
  const result = spawnSync('pnpm', ['--filter', '@scheduler/db', 'db:migrate:deploy'], {
    cwd: ROOT,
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

function start({ name, dir, entry, heap }) {
  const child = spawn(
    process.execPath,
    [`--max-old-space-size=${String(heap)}`, '--enable-source-maps', entry],
    {
      cwd: `${ROOT}/${dir}`,
      stdio: 'inherit',
      // Render gives the public port as PORT; the API reads API_PORT.
      env: name === 'api' ? { ...process.env, API_PORT: process.env.PORT ?? '3100' } : process.env,
    },
  );
  log(`started ${name} (pid ${String(child.pid)}, heap ${String(heap)} MB)`);
  return { name, child };
}

migrate();
const running = APPS.map(start);
let stopping = false;

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const { child } of running) if (child.exitCode === null) child.kill('SIGTERM');
  setTimeout(() => {
    for (const { child } of running) if (child.exitCode === null) child.kill('SIGKILL');
    process.exit(code);
  }, STOP_GRACE_MS).unref();
  Promise.all(
    running.map(({ child }) =>
      child.exitCode === null ? new Promise((resolve) => child.once('exit', resolve)) : null,
    ),
  ).then(() => process.exit(code));
}

for (const { name, child } of running) {
  child.once('exit', (code, signal) => {
    if (stopping) return;
    log(`${name} exited (${signal ?? `code ${String(code)}`}); stopping the others`);
    stopAll(1);
  });
}
process.once('SIGTERM', () => stopAll(0));
process.once('SIGINT', () => stopAll(0));
