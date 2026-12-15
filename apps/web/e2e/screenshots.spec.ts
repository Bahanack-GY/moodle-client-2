/**
 * Every screen in light + dark at 1280×800 and 375×812 → apps/web/screenshots/.
 * Full-page captures, so overflow / clipping shows up.
 */
import { test } from '@playwright/test';
import { settle } from './helpers.ts';
import { SCREENS, open } from './pages.ts';

const SIZES = [
  { tag: '1280', viewport: { width: 1280, height: 800 } },
  { tag: '375', viewport: { width: 375, height: 812 } },
] as const;

for (const size of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`${size.tag} ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      for (const s of SCREENS) {
        test(s.name, async ({ page }) => {
          await open(page, s);
          await settle(page);
          if (s.prepare) await s.prepare(page);
          await page.screenshot({ path: `screenshots/${s.name}--${size.tag}-${scheme}.png`, fullPage: true });
        });
      }
    });
  }
}
