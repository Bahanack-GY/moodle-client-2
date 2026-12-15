/**
 * Test helpers: render the real app (router + providers) against the MSW
 * mocks, signed in as a seeded user; run axe-core on what's rendered.
 */
import type { ReactElement, ReactNode } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient } from '@tanstack/react-query';
import axe from 'axe-core';
import { expect } from 'vitest';
import { AppProviders } from '../app/App.tsx';
import { routes } from '../app/router.tsx';
import { tokenStore } from '../api/client.ts';

export type SeedUser = 'etu.mbarga' | 'etu.fotso' | 'prof.ngono';
const IDS: Record<SeedUser, string> = { 'etu.mbarga': 'u-mbarga', 'etu.fotso': 'u-fotso', 'prof.ngono': 'u-ngono' };

export function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
}

/** Render the whole app at `path`, optionally already signed in. */
export function renderApp(path: string, opts: { as?: SeedUser } = {}): RenderResult & { router: ReturnType<typeof createMemoryRouter> } {
  if (opts.as) tokenStore.set(`mock.${IDS[opts.as]}`, false);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <AppProviders client={testQueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return Object.assign(result, { router });
}

/** Render any component inside the app providers (i18n, query, auth, tooltips). */
export function renderWithProviders(ui: ReactElement): RenderResult {
  return render(<AppProviders client={testQueryClient()}>{ui}</AppProviders>);
}

export function Providers({ children }: { children: ReactNode }) {
  return <AppProviders client={testQueryClient()}>{children}</AppProviders>;
}

/**
 * axe-core on a rendered tree; fails on serious/critical violations.
 * Colour contrast can't be computed in jsdom (no layout/CSS) — it is checked
 * by the token tables (spec §3.3) and by axe in Playwright on real pages.
 */
export async function expectNoA11yViolations(node: Element = document.body) {
  const res = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    resultTypes: ['violations'],
  });
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = bad.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.target.join(' ')).join('\n  ')}`).join('\n');
  expect(bad, summary).toHaveLength(0);
}
