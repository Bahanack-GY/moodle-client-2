import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { apiToken, call, expect, getFreshStudent, RUN, test, type Account } from './fixtures.ts';

/**
 * The PACKAGED desktop app (apps/desktop/release/<v>/win-unpacked), driven
 * through its own window, with a proxy in front of central so the test can
 * cut the network: offline work, automatic catch-up (S6/S7), offline login.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.E2E_DESKTOP_EXE ?? path.resolve(here, '../../desktop/release/0.1.0/win-unpacked/MoodleClient.exe');
const LOCAL_PORT = 5197;
const PROXY_PORT = 5196;
const CENTRAL = new URL(process.env.E2E_API ?? 'http://localhost:5000/api/v1');

/** Forwards to central while `online`; otherwise refuses like a dead network. */
function startProxy() {
  const state = { online: true };
  const sockets = new Set<net.Socket>();
  const server = http.createServer((req, res) => {
    if (!state.online) return req.socket.destroy();
    const up = http.request({ host: CENTRAL.hostname, port: CENTRAL.port, path: req.url, method: req.method, headers: { ...req.headers, host: CENTRAL.host } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.listen(PROXY_PORT, '127.0.0.1');
  return {
    state,
    goOffline() {
      state.online = false;
      for (const s of sockets) s.destroy();
    },
    goOnline() {
      state.online = true;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

async function launch(dataDir: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    executablePath: EXE,
    args: [],
    env: { ...process.env, LOCAL_DATA_DIR: dataDir, LOCAL_PORT: String(LOCAL_PORT), CENTRAL_SYNC_URL: `http://127.0.0.1:${PROXY_PORT}/api/v1` },
    timeout: 60_000,
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return { app, win };
}

const syncPill = (win: Page) => win.getByRole('button', { name: /^État de synchronisation/ }).first();

test.describe('desktop app (packaged)', () => {
  test.describe.configure({ timeout: 300_000 });

  let proxy: ReturnType<typeof startProxy>;
  let dataDir: string;
  let me: Account;
  test.beforeAll(async () => {
    me = await getFreshStudent();
    proxy = startProxy();
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'mc-desktop-e2e-'));
  });
  test.afterAll(async () => {
    await proxy?.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test('first login, offline work, automatic catch-up, offline login after restart', async () => {
    let { app, win } = await launch(dataDir);
    try {
      // First run: no profile on this machine yet -> the login form adds one (needs the network once).
      await win.getByLabel(/^Nom d.utilisateur$/).fill(me.username);
      await win.getByLabel(/^Mot de passe$/).fill(me.password);
      await win.getByRole('button', { name: /^(Ajouter et se connecter|Se connecter)$/ }).click();
      await win.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60_000 });
      await expect(syncPill(win)).toHaveAccessibleName(/À jour|Synchronisé/, { timeout: 90_000 });
      await expect(win.getByRole('navigation').first().getByRole('link', { name: /^Devoirs/ })).toBeVisible();

      // Network gone: the app says so calmly and keeps working.
      proxy.goOffline();
      await win.getByRole('navigation').first().getByRole('link', { name: /^Devoirs/ }).click();
      await win.getByRole('main').getByRole('link', { name: /Génie Logiciel.*TP1/ }).click();
      const draft = `Brouillon hors ligne ${RUN}`;
      await win.getByRole('textbox', { name: /Texte en ligne/ }).fill(draft);
      await win.getByRole('button', { name: /^Enregistrer le brouillon$/ }).click();
      await expect(win.getByText(/Brouillon enregistré sur cet appareil|En attente d’envoi/).first()).toBeVisible();
      await expect(syncPill(win)).toHaveAccessibleName(/Hors ligne|en attente/, { timeout: 60_000 });

      // Network back: the pending draft leaves on its own, without the user doing anything (S6/S7).
      proxy.goOnline();
      const token = await apiToken(me);
      await expect
        .poll(async () => {
          const list = await call<{ name: string; courseTitle?: string; submission: { submissionText?: string } | null }[]>('GET', '/assignments', { token });
          return list.body.some((a) => a.submission?.submissionText?.includes(draft));
        }, { timeout: 120_000, intervals: [3_000] })
        .toBe(true);
      await expect(syncPill(win)).toHaveAccessibleName(/À jour|Synchronisé/, { timeout: 60_000 });
    } finally {
      await app.close();
    }

    // Restart with no network: pick the profile and sign in offline.
    proxy.goOffline();
    ({ app, win } = await launch(dataDir));
    try {
      await win.getByRole('button', { name: new RegExp(`Continuer en tant que ${me.name}`) }).click();
      await win.getByLabel('Mot de passe', { exact: true }).fill(me.password);
      await win.getByRole('button', { name: /^Se connecter$/ }).click();
      await win.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
      await win.getByRole('navigation').first().getByRole('link', { name: /^Mes cours/ }).click();
      await expect(win.getByRole('main').getByRole('link', { name: /Interaction Homme-Machine/ }).first()).toBeVisible();
    } finally {
      await app.close();
      proxy.goOnline();
    }
  });
});
