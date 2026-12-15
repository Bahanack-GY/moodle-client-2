import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

export type Who = 'etu.mbarga' | 'etu.fotso' | 'prof.ngono' | 'admin' | 'adm.kamga';

/** Web sign-in through the real form (mocked backend). */
export async function loginWeb(page: Page, who: Who = 'etu.mbarga') {
  await page.goto('/login');
  await page.getByLabel(/^(Nom d’utilisateur|Username)$/).fill(who);
  await page.getByLabel(/^(Mot de passe|Password)$/).fill('secret');
  await page.getByRole('button', { name: /^(Se connecter|Sign in)$/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** Desktop (simulated Electron renderer) sign-in through the profile picker. */
export async function loginDesktop(page: Page, name = 'Aïcha Mbarga') {
  await page.goto('/login?client=desktop');
  await page.getByRole('button', { name: new RegExp(`Continuer en tant que ${name}`) }).click();
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** Wait until data is on screen: no skeletons, network idle, fonts loaded. */
export async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.animate-pulse-soft')).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(300);
}

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: string[]; html: string; failureSummary?: string }[];
}

/**
 * One documented exception: calendar month cells follow the ARIA grid pattern
 * of spec §5.8 — their name is the date + event count ("mardi 8 décembre,
 * 1 événement") while the event chips inside are content, not label. axe's
 * label-in-name heuristic (2.5.3) treats the chips as visible label text.
 * Only that rule, only role="gridcell" nodes; everything else is checked.
 */
function isCalendarCellLabelInName(v: AxeViolation, n: AxeViolation['nodes'][number]) {
  return v.id === 'label-content-name-mismatch' && /role="gridcell"/.test(n.html);
}

/** axe-core in the real browser (computes colour contrast, unlike jsdom). */
export async function runAxe(page: Page): Promise<AxeViolation[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ content: AXE_SOURCE });
  const res = await page.evaluate(async () => {
    // @ts-expect-error injected global
    const r = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      resultTypes: ['violations'],
    });
    return r.violations as AxeViolation[];
  });
  return res
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !isCalendarCellLabelInName(v, n)) }))
    .filter((v) => v.nodes.length > 0);
}

export function describeViolations(v: AxeViolation[]) {
  return v.map((x) => `${x.id} (${x.impact}) ${x.help}\n   ${x.nodes.slice(0, 5).map((n) => n.target.join(' ')).join('\n   ')}`).join('\n');
}
