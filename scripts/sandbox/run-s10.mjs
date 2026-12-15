#!/usr/bin/env node
/**
 * S10 on a blank machine, automated with Windows Sandbox (Windows 10/11 Pro).
 *
 *   node scripts/sandbox/run-s10.mjs [--server http://192.168.1.40:5000] [--out <dir>]
 *
 * Copies the built installer + s10-sandbox-test.ps1 into a read-only folder,
 * starts a fresh Windows Sandbox whose logon command runs the test, then waits
 * for C:\mc\out\done.txt (mapped to <out>) and prints result.json. Screenshots
 * of the installer pages and the app land in <out>. The Sandbox is discarded
 * when its window is closed.
 *
 * The server must be reachable from the Sandbox (host LAN address, not localhost).
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
};
const server = arg('--server', 'http://192.168.1.40:5000');
const outDir = path.resolve(arg('--out', path.join(root, 'apps', 'desktop', 'release', 'sandbox-s10', 'out')));
const inDir = path.join(path.dirname(outDir), 'in');

const version = JSON.parse(readFileSync(path.join(root, 'apps', 'desktop', 'package.json'), 'utf8')).version;
const installer = `MoodleClient-Setup-${version}.exe`;
const installerPath = path.join(root, 'apps', 'desktop', 'release', version, installer);
if (!existsSync(installerPath)) throw new Error(`build the installer first: ${installerPath}`);

rmSync(inDir, { recursive: true, force: true });
rmSync(outDir, { recursive: true, force: true });
mkdirSync(inDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
copyFileSync(installerPath, path.join(inDir, installer));
copyFileSync(path.join(root, 'scripts', 'sandbox', 's10-sandbox-test.ps1'), path.join(inDir, 's10-sandbox-test.ps1'));
writeFileSync(
  path.join(inDir, 'test.json'),
  JSON.stringify(
    {
      server,
      installer,
      username: process.env.S10_USER ?? 'etu.fotso',
      password: process.env.S10_PASSWORD ?? 'Etu_Dev_2026!',
      teacherMoodleId: Number(process.env.S10_TEACHER_ID ?? 3),
      message: `Test S10 machine vierge ${new Date().toISOString().slice(0, 16)}`,
    },
    null,
    2,
  ),
);

const wsb = path.join(path.dirname(outDir), 's10.wsb');
writeFileSync(
  wsb,
  `<Configuration>
  <Networking>Enable</Networking>
  <MemoryInMB>4096</MemoryInMB>
  <MappedFolders>
    <MappedFolder><HostFolder>${inDir}</HostFolder><SandboxFolder>C:\\mc\\in</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>${outDir}</HostFolder><SandboxFolder>C:\\mc\\out</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\\mc\\in\\s10-sandbox-test.ps1</Command>
  </LogonCommand>
</Configuration>
`,
);

console.log(`Starting Windows Sandbox (server ${server}) …`);
spawn('cmd.exe', ['/c', 'start', '', wsb], { detached: true, stdio: 'ignore' }).unref();

const deadline = Date.now() + 25 * 60_000;
while (!existsSync(path.join(outDir, 'done.txt')) && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 5000));
}
const resultFile = path.join(outDir, 'result.json');
const results = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : {};
console.log(existsSync(path.join(outDir, 'done.txt')) ? '\nSandbox test finished.' : '\nTimed out waiting for the Sandbox test.');
for (const [k, v] of Object.entries(results)) console.log(`${v === 'ok' ? '✓' : '✗'} ${k}${v === 'ok' ? '' : ` — ${v}`}`);
console.log(`\nlog + screenshots: ${outDir}\n  ${readdirSync(outDir).join('\n  ')}`);
process.exit(Object.values(results).every((v) => v === 'ok') && Object.keys(results).length > 0 ? 0 : 1);
