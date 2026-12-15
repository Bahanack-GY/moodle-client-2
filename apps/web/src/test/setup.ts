import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { allRoutes, resetMocks } from '../mocks/index.ts';
import { tokenStore } from '../api/client.ts';
import { resetPreferences } from '../lib/preferences.ts';
import i18n from '../i18n/index.ts';
import en from '../i18n/en/index.ts';

// Tests switch languages synchronously: register English up front.
i18n.addResourceBundle('en', 'translation', en, true, true);

// --- jsdom gaps used by Radix / our code ---
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
window.HTMLElement.prototype.scrollTo ??= function () {};
// axe probes canvas for icon ligatures; jsdom has none.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
// Node's createObjectURL can't read a jsdom Blob: always stub.
URL.createObjectURL = () => 'blob:mock';
URL.revokeObjectURL = () => {};

// Feature routes are lazy-loaded: the first import of a screen can exceed 1 s.
configure({ asyncUtilTimeout: 5000 });

/** Same mock routes as the browser, exercised through real fetch calls. */
export const server = setupServer(...allRoutes.map((r) => r.handler));

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(async () => {
  resetMocks();
  tokenStore.clear();
  localStorage.clear();
  sessionStorage.clear();
  resetPreferences();
  await i18n.changeLanguage('fr');
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
