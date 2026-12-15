/**
 * axe-core on every screen, light and dark, in a real browser (so colour
 * contrast is computed). Zero serious/critical violations allowed.
 */
import { expect, test } from '@playwright/test';
import { describeViolations, runAxe, settle } from './helpers.ts';
import { SCREENS, open } from './pages.ts';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe (${scheme})`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 1280, height: 800 } });
    for (const s of SCREENS) {
      test(s.name, async ({ page }) => {
        await open(page, s);
        await settle(page);
        if (s.prepare) {
          await s.prepare(page);
          await settle(page);
        }
        const v = await runAxe(page);
        expect(v, describeViolations(v)).toHaveLength(0);
      });
    }
  });
}

test.describe('axe (phone, light)', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  for (const s of SCREENS.filter((x) => ['login-web', 'dashboard-student', 'course-detail', 'messages', 'calendar', 'register-teacher', 'catalogue', 'admin-teacher-application-detail', 'demandes-teacher', 'demandes-window-dialog'].includes(x.name))) {
    test(s.name, async ({ page }) => {
      await open(page, s);
      await settle(page);
      const v = await runAxe(page);
      expect(v, describeViolations(v)).toHaveLength(0);
    });
  }
});
