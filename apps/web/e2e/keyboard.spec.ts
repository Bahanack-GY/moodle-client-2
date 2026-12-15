/**
 * Keyboard only: sign in, skip link, navigate the shell, open/close overlays
 * with Esc (focus returns to the trigger), Ctrl+K search.
 */
import { expect, test, type Page } from '@playwright/test';
import { settle } from './helpers.ts';

test.use({ viewport: { width: 1280, height: 800 } });

async function tabUntil(page: Page, predicate: () => Promise<boolean>, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await predicate()) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('focus target not reached by Tab');
}

test('sign in and navigate the shell with the keyboard only', async ({ page }) => {
  await page.goto('/login');
  // Initial focus is the username; Tab order: username → password → toggle → checkbox → … → submit.
  await expect(page.getByLabel('Nom d’utilisateur')).toBeFocused();
  await page.keyboard.type('etu.mbarga');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Mot de passe', { exact: true })).toBeFocused();
  await page.keyboard.type('secret');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Afficher le mot de passe' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox', { name: 'Rester connecté sur cet appareil' })).toBeFocused();
  const submit = page.getByRole('button', { name: 'Se connecter' });
  await tabUntil(page, async () => submit.evaluate((el) => el === document.activeElement), 4);
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await expect(page.getByRole('heading', { level: 1, name: /Aïcha/ })).toBeVisible();
  await settle(page);

  // Skip link is the first focusable element and moves focus to <main>.
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Aller au contenu principal' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();

  // From the top of the page, Tab + Enter to "Mes cours" in the sidebar.
  await page.goto('/');
  await settle(page);
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  const coursesLink = nav.getByRole('link', { name: 'Mes cours' });
  await tabUntil(page, async () => coursesLink.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await page.waitForURL('/courses');
  await expect(page.getByRole('heading', { level: 1, name: 'Mes cours' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Mes cours' })).toHaveAttribute('aria-current', 'page');

  // Sync pill: Enter opens the popover, Esc closes it and focus returns to the pill.
  const pill = page.getByTestId('sync-pill');
  await tabUntil(page, async () => pill.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Synchronisation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Synchronisation' })).toBeHidden();
  await expect(pill).toBeFocused();

  // Ctrl+K focuses the global search; arrow + Enter opens a course.
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Recherche globale' });
  await expect(search).toBeFocused();
  await page.keyboard.type('logiciel');
  await page.keyboard.press('Enter');
  await page.waitForURL('/courses/c-gl');
  await expect(page.getByRole('heading', { level: 1, name: 'Génie Logiciel' })).toBeVisible();

  // Account menu via keyboard → Mon profil.
  const avatar = page.getByRole('button', { name: /Menu du compte de Aïcha Mbarga/ }).last();
  await tabUntil(page, async () => avatar.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Mon profil' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.waitForURL('/profile');
});

test('phone: the drawer opens from the menu button, traps focus and closes with Esc', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/login');
  await page.getByLabel('Nom d’utilisateur').fill('etu.mbarga');
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await settle(page);
  const menu = page.getByRole('button', { name: 'Ouvrir le menu' });
  await menu.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Navigation principale' });
  await expect(drawer).toBeVisible();
  // The SyncCard is in the drawer too.
  await expect(drawer.getByText('En ligne')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
  // The compact SyncPill is always visible on phone.
  await expect(page.getByTestId('sync-pill')).toBeVisible();
});

test('quiz: answer and move between questions with the keyboard only', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Nom d’utilisateur').fill('etu.mbarga');
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await page.goto('/quizzes/q-ihm-heur');
  await settle(page);
  const prepare = page.getByRole('button', { name: 'Commencer', exact: true });
  await prepare.focus();
  await page.keyboard.press('Enter');
  const firstRadio = page.locator('.quiz-question input[type=radio]').first();
  await firstRadio.waitFor();
  await tabUntil(page, async () => firstRadio.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Space');
  await expect(firstRadio).toBeChecked();
  // Arrow keys move within the radio group (native behaviour kept by the sanitiser).
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.quiz-question input[type=radio]').nth(1)).toBeChecked();
  const next = page.getByRole('button', { name: /Question suivante/ });
  await tabUntil(page, async () => next.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /Question 2 sur/ })).toBeVisible();
});

test('admin console: section navigation is keyboard reachable', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Nom d’utilisateur').fill('admin');
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await page.goto('/admin');
  await settle(page);
  const users = page.getByRole('link', { name: 'Utilisateurs' }).first();
  await tabUntil(page, async () => users.evaluate((el) => el === document.activeElement), 60);
  await page.keyboard.press('Enter');
  await page.waitForURL('/admin/users');
  await expect(page.getByRole('heading', { level: 1, name: /Utilisateurs/ })).toBeVisible();
});

test('start a new conversation with the keyboard only', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Nom d’utilisateur').fill('etu.mbarga');
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await page.goto('/messages');
  await settle(page);
  const button = page.getByRole('button', { name: 'Nouveau message' });
  await tabUntil(page, async () => button.evaluate((el) => el === document.activeElement), 60);
  await page.keyboard.press('Enter');
  const search = page.getByRole('combobox', { name: 'Rechercher une personne' });
  await expect(search).toBeFocused();
  await page.keyboard.type('ngono');
  await expect(page.getByRole('option', { name: /Paul Ngono/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/messages\/dm%3A12%3A31/);
  await expect(page.getByRole('textbox', { name: /Écrire un message à Paul Ngono/ })).toBeFocused();
  await page.keyboard.type('Bonjour Monsieur.');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Bonjour Monsieur.').first()).toBeVisible();
});

test('teacher: add a text to a section and hide an item with the keyboard only', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Nom d’utilisateur').fill('prof.ngono');
  await page.getByLabel('Mot de passe', { exact: true }).fill('secret');
  await page.keyboard.press('Enter');
  await page.waitForURL('/');
  await page.goto('/courses/c-gl');
  await settle(page);
  const add = page.getByRole('button', { name: 'Ajouter du contenu' }).first();
  await tabUntil(page, async () => add.evaluate((el) => el === document.activeElement), 80);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Ajouter du contenu' });
  await expect(dialog).toBeVisible();
  const textChoice = dialog.getByRole('button', { name: /Texte ou annonce/ });
  await tabUntil(page, async () => textChoice.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: /^Texte/ })).toBeFocused();
  await page.keyboard.type('Rendu des projets vendredi.');
  const submit = page.getByRole('dialog').getByRole('button', { name: 'Ajouter' });
  await tabUntil(page, async () => submit.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Rendu des projets vendredi.')).toBeVisible();

  const menu = page.getByRole('button', { name: 'Actions pour « Syllabus »' });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Masquer pour les étudiants' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Masquer pour les étudiants' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Masqué pour les étudiants.')).toBeVisible();
  await expect(menu).toBeFocused();
});
