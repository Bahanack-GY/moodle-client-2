import { useMemo, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { I18nextProvider } from 'react-i18next';
import { Toaster } from 'sonner';
import i18n from '../i18n/index.ts';
import { AuthProvider } from '../auth/AuthProvider.tsx';
import { TooltipProvider } from '../components/ui/overlay.tsx';
import { isApiError } from '../api/client.ts';
import { resolvedTheme, usePreferences } from '../lib/preferences.ts';
import { createAppRouter } from './router.tsx';
import { setPrefetchClient } from './prefetch.ts';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Don't hammer the backend on errors the user must act on.
        retry: (count, err) => {
          if (isApiError(err) && (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 400)) return false;
          return count < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}

export function AppProviders({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const [qc] = useState(() => {
    const c = client ?? createQueryClient();
    setPrefetchClient(c);
    return c;
  });
  const prefs = usePreferences();
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={qc}>
        <TooltipProvider delayDuration={300}>
          <AuthProvider>{children}</AuthProvider>
          <Toaster
            position="bottom-right"
            theme={resolvedTheme(prefs)}
            toastOptions={{ className: 'font-sans' }}
            closeButton
            containerAriaLabel={i18n.t('common.close')}
          />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}

export function App() {
  const router = useMemo(() => createAppRouter(), []);
  return (
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
