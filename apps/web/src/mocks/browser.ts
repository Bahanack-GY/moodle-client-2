import { setupWorker } from 'msw/browser';
import { selectRoutes } from './index.ts';
import { loadScenarioFromUrl } from './db.ts';

/** Starts the Service Worker mock layer in the browser (dev only). */
export async function startMockWorker(spec: string | undefined) {
  const routes = selectRoutes(spec);
  if (routes.length === 0) return;
  loadScenarioFromUrl();
  const worker = setupWorker(...routes.map((r) => r.handler));
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
  console.info(`[mocks] ${routes.length} endpoint(s) mocked (VITE_MOCK_API=${spec ?? 'all'})`);
}
