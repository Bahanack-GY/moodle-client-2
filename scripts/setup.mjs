#!/usr/bin/env node
/**
 * One-command install of the development environment.
 *
 *   node scripts/setup.mjs              # everything (Docker stack + Moodle + build)
 *   node scripts/setup.mjs --no-docker  # dependencies, .env, Prisma, build only
 *   node scripts/setup.mjs --no-build   # skip the final compilation
 *
 * Steps (each one is idempotent, so the script can be re-run safely):
 *   1. checks Node (>= 22.18) and Docker;
 *   2. installs pnpm through Corepack if it is missing (version pinned in package.json);
 *   3. pnpm install (versions locked by pnpm-lock.yaml);
 *   4. creates .env from .env.example with freshly generated secrets (never overwrites an existing .env);
 *   5. generates the Prisma clients;
 *   6. starts the Docker stack (Moodle, Postgres x2, LiveKit, Mailpit), waits for Moodle,
 *      configures it (web services, authoring plugin, test accounts) and migrates the central DB;
 *   7. compiles every package and the web app.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const withDocker = !args.has('--no-docker');
const withBuild = !args.has('--no-build');

const step = (n, msg) => console.log(`\n\x1b[1m[${n}/7] ${msg}\x1b[0m`);
const ok = (msg) => console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\n\x1b[31m✗ ${msg}\x1b[0m`);
  process.exit(1);
};

function run(cmd, { allowFail = false, quiet = false } = {}) {
  if (!quiet) console.log(`  $ ${cmd}`);
  const r = spawnSync(cmd, { cwd: root, stdio: quiet ? 'pipe' : 'inherit', shell: true, encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) fail(`Command failed: ${cmd}`);
  return r;
}

const has = (cmd) => spawnSync(cmd, { shell: true, stdio: 'pipe' }).status === 0;

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
}

async function waitFor(label, check, timeoutMs) {
  const start = Date.now();
  process.stdout.write(`  waiting for ${label} `);
  while (Date.now() - start < timeoutMs) {
    if (await check()) {
      console.log('ready');
      return;
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 5000));
  }
  fail(`${label} did not answer within ${Math.round(timeoutMs / 60000)} min. Check: docker compose logs`);
}

// 1. Prerequisites -----------------------------------------------------------
step(1, 'Checking prerequisites');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) fail(`Node >= 22.18 required (found ${process.version}). See .nvmrc.`);
ok(`Node ${process.version}`);
if (withDocker) {
  if (!has('docker --version')) fail('Docker is required (or run with --no-docker). https://docs.docker.com/get-docker/');
  if (!has('docker compose version')) fail('Docker Compose v2 is required (`docker compose`).');
  ok('Docker + Compose');
}

// 2. pnpm --------------------------------------------------------------------
step(2, 'pnpm');
const pinned = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager ?? 'pnpm';
if (!has('pnpm --version')) {
  console.log(`  pnpm not found: enabling Corepack (${pinned})`);
  run('corepack enable');
  run(`corepack prepare ${pinned} --activate`);
}
ok(`pnpm ${run('pnpm --version', { quiet: true }).stdout.trim()}`);

// 3. Dependencies ------------------------------------------------------------
step(3, 'Installing dependencies (pnpm-lock.yaml)');
run('pnpm install --frozen-lockfile');

// 4. Environment file --------------------------------------------------------
step(4, 'Environment variables (.env)');
const envPath = path.join(root, '.env');
if (existsSync(envPath)) {
  ok('.env already exists: left untouched');
} else {
  copyFileSync(path.join(root, '.env.example'), envPath);
  const secret = () => randomBytes(32).toString('base64');
  const env = readFileSync(envPath, 'utf8')
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET="${secret()}"`)
    .replace(/^TOKEN_ENC_KEY=.*$/m, `TOKEN_ENC_KEY="${secret()}"`);
  writeFileSync(envPath, env);
  ok('.env created from .env.example with new JWT_SECRET and TOKEN_ENC_KEY');
}

// 5. Prisma ------------------------------------------------------------------
step(5, 'Prisma clients');
run('pnpm db:generate');

// 6. Docker stack + Moodle ---------------------------------------------------
step(6, withDocker ? 'Docker stack, Moodle and central database' : 'Docker stack (skipped: --no-docker)');
if (withDocker) {
  run('pnpm stack:up');
  await waitFor('the central database (port 5434)', () => portOpen(5434), 3 * 60_000);
  run('pnpm --filter @mc/db migrate:central:deploy');
  // The very first start installs Moodle: this takes several minutes.
  await waitFor(
    'Moodle (http://localhost:8080, first install takes a few minutes)',
    async () => {
      try {
        const r = await fetch('http://localhost:8080/login/index.php', { redirect: 'manual' });
        return r.status < 500;
      } catch {
        return false;
      }
    },
    20 * 60_000,
  );
  run('pnpm moodle:setup');
  ok('Moodle configured (web services, authoring plugin, test accounts)');
}

// 7. Build -------------------------------------------------------------------
step(7, withBuild ? 'Compiling' : 'Compiling (skipped: --no-build)');
if (withBuild) run('pnpm build');

console.log(`
\x1b[32m\x1b[1mReady.\x1b[0m Start the app in two terminals:

  pnpm server:dev      # central server  -> http://localhost:5000/api/v1/health
  pnpm web:dev         # web app         -> http://localhost:5173
  pnpm desktop:dev     # (optional) desktop app, needs web:dev

Test accounts (local dev Moodle only): etu.mbarga / Etu_Dev_2026!, prof.ngono / Prof_Dev_2026!, admin / Moodle_Dev_2026!
`);
