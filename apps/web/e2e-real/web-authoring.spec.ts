/**
 * Teacher authoring (ADR-011) on the real stack: a teacher adds a section, a
 * text page, a file and a two-question quiz from the course page; a student of
 * the course then sees them and takes the quiz (graded by Moodle).
 * Needs the local_mcauthoring plugin in the dev Moodle (pnpm moodle:plugin).
 * Everything is created in a "ZZ UI … <run>" section, deleted at the end.
 */
import { ACCOUNTS, apiToken, call, expect, expectToast, getFreshStudent, login, RUN, test } from './fixtures.ts';

const SECTION = `ZZ UI section ${RUN}`;
const PAGE = `ZZ UI page ${RUN}`;
const FILE = `zz-ui-fichier-${RUN}`;
const QUIZ = `ZZ UI Quiz ${RUN}`;

type Course = { id: string; shortName: string; sections: { id: string; name: string }[] };

async function ihmId(token: string): Promise<string> {
  const list = await call<{ id: string; shortName: string }[]>('GET', '/courses', { token });
  return list.body.find((c) => c.shortName === 'IHM')!.id;
}

test.describe.configure({ mode: 'serial' });

test.describe('teacher authoring (web)', () => {
  test.afterAll(async () => {
    // Remove the test section with everything in it.
    const token = await apiToken(ACCOUNTS.teacher);
    const course = await call<Course>('GET', `/courses/${await ihmId(token)}`, { token });
    for (const s of course.body.sections.filter((x) => x.name === SECTION)) await call('DELETE', `/authoring/sections/${s.id}`, { token });
  });

  test('a teacher adds a section, a text page, a file and a quiz with two questions', async ({ page }) => {
    const token = await apiToken(ACCOUNTS.teacher);
    await login(page, ACCOUNTS.teacher);
    await page.goto(`/courses/${await ihmId(token)}`);

    await page.getByRole('button', { name: 'Ajouter une section' }).click();
    let dialog = page.getByRole('dialog', { name: 'Ajouter une section' });
    await dialog.getByLabel('Nom de la section').fill(SECTION);
    await dialog.getByRole('button', { name: 'Ajouter' }).click();
    await expectToast(page, /Section ajoutée/);
    const heading = page.getByRole('heading', { level: 3, name: new RegExp(SECTION) });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    const trigger = heading.getByRole('button');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    // The section's own "Ajouter du contenu" (the last section in the list).
    const addContent = page.getByRole('button', { name: 'Ajouter du contenu' }).last();

    // Text page
    await addContent.click();
    dialog = page.getByRole('dialog', { name: 'Ajouter du contenu' });
    await expect(dialog).toContainText(SECTION);
    await dialog.getByRole('button', { name: /Page de texte/ }).click();
    dialog = page.getByRole('dialog', { name: 'Page de texte' });
    await dialog.getByLabel(/^Titre/).fill(PAGE);
    await dialog.getByLabel(/^Texte/).fill(`Bienvenue dans la section de test ${RUN}.\n\nDeuxième paragraphe.`);
    await dialog.getByRole('button', { name: 'Ajouter' }).click();
    await expectToast(page, /Ajouté au cours/);
    await expect(page.getByRole('button', { name: new RegExp('^' + PAGE) })).toBeVisible();

    // File
    await addContent.click();
    await page.getByRole('dialog', { name: 'Ajouter du contenu' }).getByRole('button', { name: /^Fichiers/ }).click();
    dialog = page.getByRole('dialog', { name: 'Fichiers' });
    await dialog.getByTestId('authoring-file-input').setInputFiles({ name: `${FILE}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Fichier de test ${RUN}`) });
    await expect(dialog.getByText(`${FILE}.txt`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Ajouter' }).click();
    await expectToast(page, /1 fichier ajouté au cours/);
    await expect(page.getByText(FILE, { exact: true })).toBeVisible();

    // Quiz: a multiple-choice question (first choice right) and a true / false one ("Vrai").
    await addContent.click();
    await page.getByRole('dialog', { name: 'Ajouter du contenu' }).getByRole('button', { name: /^Quiz/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Nouveau quiz' })).toBeVisible();
    await page.getByLabel(/^Titre du quiz/).fill(QUIZ);
    await page.getByLabel('Énoncé').fill('Quelle heuristique couvre le bouton « Annuler » ?');
    await page.getByRole('textbox', { name: 'Proposition 1', exact: true }).fill('Contrôle et liberté de l’utilisateur');
    await page.getByRole('textbox', { name: 'Proposition 2', exact: true }).fill('Esthétique et design minimaliste');
    await page.getByRole('textbox', { name: 'Proposition 3', exact: true }).fill('Aide et documentation');
    await page.getByRole('button', { name: 'Ajouter une question' }).click();
    await page.getByRole('menuitem', { name: /Vrai ou faux/ }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Question 2' })).toBeVisible();
    await page.getByLabel('Énoncé').fill('La visibilité de l’état du système est une heuristique de Nielsen.');
    await page.getByLabel(/^Note sur/).fill('10');
    await page.getByRole('button', { name: 'Publier le quiz' }).click();
    await expectToast(page, /Quiz publié/);
    await expect(page.getByRole('link', { name: new RegExp(QUIZ) }).or(page.getByText(QUIZ)).first()).toBeVisible({ timeout: 30_000 });
  });

  test('a student of the course sees the new content and takes the quiz', async ({ page }) => {
    const me = await getFreshStudent();
    const token = await apiToken(me);
    await login(page, me);
    await page.goto(`/courses/${await ihmId(token)}`);
    const heading = page.getByRole('heading', { level: 3, name: new RegExp(SECTION) });
    await expect(async () => {
      if (!(await heading.isVisible())) {
        await page.reload();
        throw new Error('section not mirrored yet');
      }
    }).toPass({ timeout: 60_000, intervals: [3_000] });
    const trigger = heading.getByRole('button');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    await expect(page.getByRole('button', { name: new RegExp('^' + PAGE) })).toBeVisible();
    await expect(page.getByText(FILE, { exact: true })).toBeVisible();
    // No authoring controls for students.
    await expect(page.getByRole('button', { name: 'Ajouter du contenu' })).toHaveCount(0);

    // Read the page in-app.
    await page.getByRole('button', { name: new RegExp('^' + PAGE) }).click();
    await expect(page.getByRole('dialog', { name: PAGE })).toContainText(`Bienvenue dans la section de test ${RUN}.`);
    await page.keyboard.press('Escape');

    // Take the quiz: right answers are the first choice of each question
    // (Moodle labels true / false in the student's Moodle language).
    await page.getByRole('link', { name: new RegExp(QUIZ) }).click();
    await page.getByRole('button', { name: /^(Commencer|Reprendre)$/ }).click();
    await expect(page.getByRole('heading', { name: /Question 1 sur 2/ })).toBeVisible({ timeout: 60_000 });
    await page.locator('.quiz-question').getByRole('radio').first().check();
    await page.getByRole('button', { name: /^Question suivante$/ }).click();
    await expect(page.getByRole('heading', { name: /Question 2 sur 2/ })).toBeVisible();
    await page.locator('.quiz-question').getByRole('radio', { name: /^(Vrai|True)$/ }).check();
    await page.getByRole('button', { name: 'Revoir et envoyer' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(/Toutes les questions ont une réponse/);
    await dialog.getByRole('button', { name: /^Terminer et envoyer$/ }).click();
    await expectToast(page, /Quiz envoyé/);
    await expect(page.getByText(/Note\s*:\s*10\s*\/\s*10/).first()).toBeVisible({ timeout: 30_000 });
  });
});
