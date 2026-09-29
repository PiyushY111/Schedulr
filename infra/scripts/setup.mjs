// One-shot local setup: `pnpm bootstrap`. Safe to re-run; never overwrites an existing .env.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COMPOSE_FILE = join(ROOT, 'infra', 'compose', 'docker-compose.dev.yml');
const REQUIRED_NODE = [22, 22, 1];

const log = (msg) => process.stdout.write(`${msg}\n`);
const fail = (msg) => {
  process.stderr.write(`\n✖ ${msg}\n`);
  process.exit(1);
};

function checkNode() {
  const [major, minor, patch] = process.versions.node.split('.').map(Number);
  const current = [major, minor, patch];
  const tooOld = REQUIRED_NODE.some((part, i) => {
    const same = REQUIRED_NODE.slice(0, i).every((p, j) => p === current[j]);
    return same && current[i] < part;
  });
  if (major !== REQUIRED_NODE[0] || tooOld) {
    fail(
      `Node ${REQUIRED_NODE.join('.')}+ (22.x) is required, found ${process.versions.node}. Run \`nvm use\`.`,
    );
  }
  log(`✔ Node ${process.versions.node}`);
}

function checkDocker() {
  const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) {
    fail(
      'Docker is not running. Start Docker Desktop (or your Docker daemon) and re-run `pnpm bootstrap`.',
    );
  }
  log(`✔ Docker ${result.stdout.trim()}`);
}

function ensureEnvFile() {
  const envPath = join(ROOT, '.env');
  if (existsSync(envPath)) {
    log('✔ .env exists (left unchanged)');
    return;
  }
  copyFileSync(join(ROOT, '.env.example'), envPath);
  log('✔ Created .env from .env.example');
}

function startServices() {
  log('… Starting Postgres, Redis and Mailpit (first run pulls images)');
  execFileSync('docker', ['compose', '-f', COMPOSE_FILE, 'up', '-d', '--wait'], {
    stdio: 'inherit',
  });
  log('✔ Services healthy');
}

function runDatabaseSteps() {
  const dbPackage = JSON.parse(readFileSync(join(ROOT, 'packages', 'db', 'package.json'), 'utf8'));
  const scripts = dbPackage.scripts ?? {};
  if (!scripts['db:migrate:deploy']) {
    log('• Skipping migrations and seed (packages/db has no migrations yet)');
    return;
  }
  execFileSync('pnpm', ['--filter', '@scheduler/db', 'db:migrate:deploy'], {
    stdio: 'inherit',
    cwd: ROOT,
  });
  if (scripts['db:seed']) {
    execFileSync('pnpm', ['--filter', '@scheduler/db', 'db:seed'], { stdio: 'inherit', cwd: ROOT });
  }
  log('✔ Database migrated and seeded');
}

function printUrls() {
  const env = parseEnv(readFileSync(join(ROOT, '.env'), 'utf8'));
  const api = env.API_PUBLIC_URL ?? `http://localhost:${env.API_PORT ?? '3100'}`;
  log(`
Ready. Next: \`pnpm dev\`

  Web          http://localhost:5173
  API          ${api}  (/health, /ready)
  Bull Board   ${api}/admin/queues
  Mailpit      http://localhost:8025
  Postgres     postgresql://scheduler:scheduler@localhost:5432/scheduler
  Redis        redis://localhost:6390
`);
}

checkNode();
checkDocker();
ensureEnvFile();
startServices();
runDatabaseSteps();
printUrls();
