import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { initLanguage } from './i18n/index.ts';
import { applyDocumentPreferences, bindSystemTheme } from './lib/preferences.ts';
import { App } from './app/App.tsx';

// Start downloading the first screen's code right away, in parallel with app
// start-up (both routes are lazy; this avoids a request waterfall).
try {
  const first = window.location.pathname === '/' && (sessionStorage.getItem('mc:token') || localStorage.getItem('mc:token'))
    ? import('./features/dashboard/DashboardPage.tsx')
    : window.location.pathname.startsWith('/login') || !(sessionStorage.getItem('mc:token') || localStorage.getItem('mc:token'))
      ? import('./features/login/LoginPage.tsx')
      : null;
  void first?.catch(() => {});
} catch {
  /* storage unavailable */
}

// Theme + <html lang> before the first paint.
applyDocumentPreferences();
bindSystemTheme();

async function enableMocks() {
  // Mocks run in `vite dev` (default: every endpoint) or when VITE_MOCK_API is
  // set explicitly at build time. `VITE_MOCK_API=none` disables them.
  const spec = import.meta.env.VITE_MOCK_API;
  if (!import.meta.env.DEV && !spec) return;
  if (spec === 'none') return;
  const { startMockWorker } = await import('./mocks/browser.ts');
  await startMockWorker(spec);
}

void Promise.all([enableMocks().catch((e: unknown) => console.warn('[mocks] could not start', e)), initLanguage().catch(() => {})])
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
