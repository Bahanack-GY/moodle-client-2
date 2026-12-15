import { app, BrowserWindow, desktopCapturer, dialog, Menu, net, powerMonitor, safeStorage, session, shell } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { electronSecretBox } from './crypto/secret-box.ts';
import { captureChoices, isPermissionAllowed, originOf } from './media-permissions.ts';
import { startLocalBackend } from './local-backend.ts';
import { SyncEngine } from './sync/sync-engine.service.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_PORT = Number(process.env.LOCAL_PORT ?? 5174);
const LOCAL_ORIGIN = `http://127.0.0.1:${LOCAL_PORT}`;

/**
 * Packaged app: settings come from resources/app-config.json (written at build
 * time; an IT admin can edit it after install). Dev: environment variables.
 */
interface AppFileConfig {
  centralUrl?: string;
}
function fileConfig(): AppFileConfig {
  if (!app.isPackaged) return {};
  const file = path.join(process.resourcesPath, 'app-config.json');
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as AppFileConfig) : {};
  } catch {
    return {};
  }
}

const cfg = fileConfig();
/** Accepts "https://host" or "https://host/api/v1" (admins will write either). */
function apiBase(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  return /\/api\/v\d+$/.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}
const CENTRAL_URL = apiBase(process.env.CENTRAL_SYNC_URL ?? cfg.centralUrl ?? 'http://localhost:5000');
// Packaged: the local backend serves the built UI itself (same origin as the API).
// Dev: the Vite server from apps/web.
const RENDERER_URL = app.isPackaged ? `${LOCAL_ORIGIN}/` : (process.env.MC_RENDERER_URL ?? 'http://localhost:5173');

// One instance per Windows session: a second launch focuses the existing window
// (two instances would fight over the same local port and databases).
// app.quit() would not stop this module: the second copy would go on to start a
// backend on the busy port and block on an error box. Exit at once instead.
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) app.exit(0);
// Same id as the installer (scripts/package-desktop.mjs): taskbar grouping, notifications.
app.setAppUserModelId('cm.enspy.moodleclient');

let backend: INestApplication | undefined;
let mainWindow: BrowserWindow | undefined;

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 560,
    title: 'Moodle Client',
    show: false,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [`--mc-local-port=${LOCAL_PORT}`],
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  // No menu bar (Menu.setApplicationMenu(null) in whenReady). Its zoom
  // shortcuts go with it, so keep them here (WCAG 1.4.4 resize text).
  // Copy/paste/undo in text fields are handled by Chromium itself.
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
    const wc = mainWindow!.webContents;
    const key = input.key;
    if (key === '+' || key === '=' || key === 'Add') wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4));
    else if (key === '-' || key === 'Subtract') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
    else if (key === '0') wc.setZoomLevel(0);
    else if (!app.isPackaged && input.shift && key.toLowerCase() === 'i') wc.toggleDevTools();
    else return;
    e.preventDefault();
  });
  // Links to Moodle etc. open in the user's browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(new URL(RENDERER_URL).origin)) e.preventDefault();
  });

  try {
    await mainWindow.loadURL(RENDERER_URL);
  } catch {
    const msg = app.isPackaged
      ? "L'interface n'a pas pu démarrer. Fermez et relancez l'application."
      : `The UI dev server is not running at ${RENDERER_URL}.\n\nStart it with:  pnpm web:dev`;
    await mainWindow.loadURL(`data:text/plain;charset=utf-8,${encodeURIComponent(msg)}`);
  }
}

/**
 * Calls (ADR-010). Electron grants every permission by default: only the app's
 * own pages may use the microphone, camera and screen capture. Screen sharing
 * (getDisplayMedia) needs a source: a small picker of screens and windows.
 */
function setupMediaPermissions(): void {
  const appOrigin = new URL(RENDERER_URL).origin;
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(isPermissionAllowed(permission, details.requestingUrl ?? wc?.getURL(), appOrigin));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => isPermissionAllowed(permission, requestingOrigin, appOrigin));
  ses.setDisplayMediaRequestHandler((request, callback) => {
    if (originOf(request.securityOrigin || request.frame?.url) !== appOrigin || !request.videoRequested) {
      callback(null);
      return;
    }
    void (async () => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const choices = captureChoices(sources, mainWindow?.getTitle() ?? 'Moodle Client');
        if (choices.length === 0) return callback(null);
        // One screen and nothing else to choose: share it without asking.
        let index = 0;
        if (choices.length > 1) {
          const opts = {
            type: 'question' as const,
            title: 'Partager l’écran',
            message: 'Que voulez-vous montrer à votre correspondant\u202f?',
            buttons: [...choices.map((c) => c.label), 'Annuler'],
            cancelId: choices.length,
            defaultId: 0,
            noLink: true,
          };
          const res = mainWindow ? await dialog.showMessageBox(mainWindow, opts) : await dialog.showMessageBox(opts);
          if (res.response >= choices.length) return callback(null);
          index = res.response;
        }
        // Windows can also send the computer's sound (a video being shown...).
        callback({ video: choices[index]!.source, ...(process.platform === 'win32' && request.audioRequested ? { audio: 'loopback' as const } : {}) });
      } catch {
        callback(null);
      }
    })();
  });
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  if (!isPrimaryInstance) return;
  Menu.setApplicationMenu(null);
  setupMediaPermissions();
  try {
    backend = await startLocalBackend({
      port: LOCAL_PORT,
      rendererOrigin: new URL(RENDERER_URL).origin,
      dataDir: process.env.LOCAL_DATA_DIR ?? path.join(app.getPath('userData'), 'data'),
      centralUrl: CENTRAL_URL,
      secretBox: electronSecretBox(safeStorage), // Windows DPAPI: bound to this Windows account
      deviceName: os.hostname(),
      isOnline: () => net.isOnline(),
      webRoot: app.isPackaged ? path.join(process.resourcesPath, 'web') : undefined,
    });
  } catch (err) {
    dialog.showErrorBox('Moodle Client', `Le service local n'a pas pu démarrer.\n\n${(err as Error).message}`);
    app.quit();
    return;
  }
  console.log(`[local] backend on ${LOCAL_ORIGIN}/api/v1 (central: ${CENTRAL_URL})`);

  // Waking from sleep is a typical "network is back" moment (S6).
  powerMonitor.on('resume', () => backend?.get(SyncEngine).poke());

  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void backend?.close();
});
