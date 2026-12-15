// Preload runs sandboxed, so it must be CommonJS (.cts -> .cjs). It hands the
// renderer exactly one thing: where its local backend lives. No Node access
// leaks into the page.
import { contextBridge } from 'electron';

const portArg = process.argv.find((a) => a.startsWith('--mc-local-port='));
const port = portArg ? Number(portArg.split('=')[1]) : 5174;

contextBridge.exposeInMainWorld('mc', {
  client: 'desktop',
  apiBase: `http://127.0.0.1:${port}/api/v1`,
});
