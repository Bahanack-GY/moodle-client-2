import { defineConfig, defaultClientConditions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { msw } from 'msw/vite';

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
    // Dev only: serves /mockServiceWorker.js. The mock layer (src/mocks) is
    // loaded from main.tsx behind import.meta.env.DEV, so nothing of it ships
    // in a production build unless VITE_MOCK_API is set explicitly.
    ...(command === 'serve' ? [msw({ mode: 'worker-only' })] : []),
  ],
  resolve: {
    // Consume workspace packages (@mc/types) as TypeScript source.
    conditions: ['@mc/source', ...defaultClientConditions],
  },
  // Read VITE_* variables from the monorepo root .env.
  envDir: '../../',
  build: {
    // Every screen is a lazy route. Vendors go in stable named chunks so an app
    // release doesn't invalidate them in the browser cache.
    // Only livekit-client (≈570 kB) is above 500 kB; it loads after the first
    // screen, on demand (src/realtime/RealtimeChat.tsx).
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 40 },
            { name: 'vendor-router', test: /[\\/]node_modules[\\/](react-router|cookie|set-cookie-parser)[\\/]/, priority: 35 },
            { name: 'vendor-query', test: /[\\/]node_modules[\\/]@tanstack[\\/]/, priority: 30 },
            // One icon chunk instead of dozens of tiny per-screen ones (fewer requests).
            { name: 'vendor-icons', test: /[\\/]node_modules[\\/]@hugeicons[\\/]/, priority: 30 },
            { name: 'vendor-i18n', test: /[\\/]node_modules[\\/](i18next|react-i18next|html-parse-stringify|void-elements)[\\/]/, priority: 30 },
            {
              name: 'vendor-ui',
              test: /[\\/]node_modules[\\/](sonner|tailwind-merge|clsx|class-variance-authority)[\\/]/,
              priority: 20,
              // Radix widgets stay with the screens that use them (default splitting).
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
}));
