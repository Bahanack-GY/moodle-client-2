#!/usr/bin/env node
/**
 * Builds the Windows installer for Moodle Client (M5 / S10).
 *
 *   pnpm package:desktop                      → NSIS installer in apps/desktop/release
 *   pnpm package:desktop -- --dir             → unpacked app only (faster, for smoke tests)
 *   MC_CENTRAL_URL=https://sync.example.cm pnpm package:desktop
 *
 * Steps:
 *   1. build every workspace package (tsc -b) and the web UI (vite)
 *   2. `pnpm deploy --prod` the desktop app into a self-contained staging dir
 *      with a flat (hoisted) node_modules, so electron-builder sees a plain npm
 *      layout and workspace packages become real folders
 *   3. run electron-builder on the staging dir; the web UI and app-config.json
 *      ship as extraResources (served by the local NestJS backend)
 *
 * The Electron binary comes from the electron devDependency already installed
 * in apps/desktop (no download). better-sqlite3 is N-API, so the prebuilt
 * binary works in Electron as-is: no native rebuild.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopDir = path.join(root, 'apps', 'desktop');
const releaseDir = path.join(desktopDir, 'release');
const stageDir = path.join(releaseDir, 'stage');
const dirOnly = process.argv.includes('--dir');
const centralUrl = process.env.MC_CENTRAL_URL ?? 'http://localhost:5000/api/v1';

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', cwd: root, ...opts });
  if (r.status !== 0) {
    console.error(`✗ ${cmd} exited with ${r.status}`);
    process.exit(r.status ?? 1);
  }
}

// 1. build
run('pnpm', ['exec', 'tsc', '-b']);
run('pnpm', ['--filter', '@mc/db', 'generate']);
run('pnpm', ['--filter', '@mc/web', 'build']);
const webDist = path.join(root, 'apps', 'web', 'dist');
if (!existsSync(path.join(webDist, 'index.html'))) throw new Error('apps/web/dist/index.html missing');

// 2. stage
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
run('pnpm', ['--filter', '@mc/desktop', 'deploy', '--prod', '--config.node-linker=hoisted', stageDir]);
for (const junk of ['src', 'tsconfig.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
  rmSync(path.join(stageDir, junk), { recursive: true, force: true });
}
mkdirSync(path.join(stageDir, 'resources'), { recursive: true });
cpSync(webDist, path.join(stageDir, 'resources', 'web'), { recursive: true });
writeFileSync(path.join(stageDir, 'resources', 'app-config.json'), JSON.stringify({ centralUrl }, null, 2) + '\n');

// The online server address is built in and pre-fills the installer's
// "Serveur de synchronisation" page (build/installer.nsh): people click Next,
// a school with its own server types its address. NSIS !define values cannot
// hold a double quote.
if (!/^https?:\/\/[^\s"\\]+$/.test(centralUrl)) throw new Error(`MC_CENTRAL_URL is not a valid http(s) URL: ${centralUrl}`);
const nsisInclude = path.join(stageDir, 'resources', 'installer.nsh');
writeFileSync(
  nsisInclude,
  `!define MC_DEFAULT_SERVER "${centralUrl.replace(/\/api\/v\d+\/?$/, '').replace(/\/+$/, '')}"\n` +
    `!include "${path.join(desktopDir, 'build', 'installer.nsh')}"\n`,
);

const icon = path.join(desktopDir, 'build', 'icon.ico');
const electronPkg = createRequire(path.join(desktopDir, 'package.json'))('electron/package.json');
const electronDist = path.join(desktopDir, 'node_modules', 'electron', 'dist');

// 3. electron-builder
const version = JSON.parse(readFileSync(path.join(desktopDir, 'package.json'), 'utf8')).version;
const config = {
  appId: 'cm.enspy.moodleclient',
  productName: 'Moodle Client',
  copyright: 'ENSPY — Groupe 7 IHM 2026-2027',
  electronVersion: electronPkg.version,
  electronDist,
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  directories: { app: stageDir, output: path.join(releaseDir, version) },
  files: [
    'package.json',
    'dist/**/*',
    'node_modules/**/*',
    '!**/*.{map,d.ts,d.mts,d.cts,md,markdown}',
    '!**/{test,tests,__tests__,docs,example,examples}/**',
    // The Prisma CLI and its tooling come in as optional peers of
    // @prisma/client; the desktop runs migrations itself (db/migrator.ts).
    '!node_modules/{prisma,effect,elkjs,react,react-dom,@electric-sql,@typescript,typescript}/**',
    '!node_modules/@prisma/{studio-core,engines,dev,streams-local,query-plan-executor,fetch-engine,get-platform}/**',
    // The generated local clients carry their own sqlite query compiler.
    '!node_modules/@prisma/client/runtime/*.{postgresql,mysql,sqlserver,cockroachdb}.*',
    '!node_modules/@mc/db/generated/central/**',
    // better-sqlite3: only the Windows x64 prebuild is loaded.
    '!node_modules/better-sqlite3/{deps,src}/**',
    '!node_modules/better-sqlite3/prebuilds/{darwin,linux,linuxmusl,win32-arm64,win32-ia32}*',
  ],
  asar: true,
  asarUnpack: ['**/*.node'],
  extraResources: [
    { from: path.join(stageDir, 'resources', 'web'), to: 'web' },
    { from: path.join(stageDir, 'resources', 'app-config.json'), to: 'app-config.json' },
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    ...(existsSync(icon) ? { icon } : {}),
    executableName: 'MoodleClient',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Moodle Client',
    artifactName: 'MoodleClient-Setup-${version}.${ext}',
    deleteAppDataOnUninstall: false,
    // French whatever the Windows display language (the server page is French).
    installerLanguages: ['fr_FR'],
    language: '1036',
    multiLanguageInstaller: false,
    include: nsisInclude,
  },
};
const configFile = path.join(releaseDir, 'electron-builder.json');
writeFileSync(configFile, JSON.stringify(config, null, 2));

// The workspace devDependency, not `pnpm dlx`: makensis is not long-path aware
// and the dlx cache paths overflow MAX_PATH (260) on Windows.
// makensis writes and re-reads temp files; a private TEMP avoids failures on
// machines where %TEMP% is redirected or sandboxed ("!include: could not find nstXXXX.tmp").
const buildTmp = path.join(releaseDir, 'tmp');
mkdirSync(buildTmp, { recursive: true });
process.env.TEMP = process.env.TMP = buildTmp;
run('pnpm', ['exec', 'electron-builder', '--win', ...(dirOnly ? ['--dir'] : []), '--config', configFile, '--projectDir', stageDir, '--publish', 'never']);
console.log(`\n✓ output in ${path.relative(root, path.join(releaseDir, version))}`);
