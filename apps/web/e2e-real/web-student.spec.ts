import { ACCOUNTS, apiToken, call, expect, expectToast, getFreshStudent, login, nav, RUN, test } from './fixtures.ts';

/**
 * Student jobs, done through the UI of the web client against the real stack.
 * Read-only checks use the seeded student; anything that changes Moodle uses a
 * fresh student created for this run.
 */
test.describe('student (web)', () => {
  test('dashboard shows my courses; a course opens with its content; resources open in the app', async ({ page }) => {
    await login(page, ACCOUNTS.student);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // One clear starting point after login.
    await expect(page.getByRole('region', { name: /^À faire/ })).toBeVisible();
    await nav(page, /^Mes cours/).click();
    await page.getByRole('main').getByRole('link', { name: /Interaction Homme-Machine/ }).first().click();
    await expect(page.getByRole('main').getByText(/Paul Ngono/).first()).toBeVisible();

    // Every section's content is reachable.
    await expect(page.getByRole('tabpanel').getByRole('heading', { level: 3 }).first()).toBeVisible();
    const expandAll = page.getByRole('button', { name: /Tout développer/ });
    if (await expandAll.isVisible()) await expandAll.click();
    await expect(page.getByRole('link', { name: /Les 10 heuristiques de Nielsen/ })).toBeVisible();
    await expect(page.getByRole('tabpanel').getByText(/Support de cours/).first()).toBeVisible();

    // A Moodle "page" opens inside the app as readable text, not as a raw download.
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.getByRole('link', { name: /Consignes du projet/ }).or(page.getByRole('button', { name: /Consignes du projet/ })).first().click();
    await expect(page.getByRole('dialog').or(page.getByRole('main')).getByText(/Consignes du projet/).first()).toBeVisible();
    await page.waitForTimeout(1000);
    expect(downloads, 'a page module must not download index.html').toEqual([]);
  });

  test('hand in an assignment: text + file, draft, then submit with a clear confirmation', async ({ page }) => {
    const me = await getFreshStudent();
    await login(page, me);
    await nav(page, /^Devoirs/).click();
    await page.getByRole('main').getByRole('link', { name: /Interaction Homme-Machine.*TP1/ }).click();

    const text = page.getByRole('textbox', { name: /Texte en ligne/ });
    await text.fill(`Ma réponse au TP1 (run ${RUN}). Heuristique 1 : visibilité de l’état du système.`);
    await page.locator('input[type=file]').first().setInputFiles({ name: `audit-${RUN}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Audit ${RUN}\n`) });
    await expect(page.getByText(`audit-${RUN}.txt`).first()).toBeVisible();
    await page.getByRole('button', { name: /^Enregistrer le brouillon$/ }).click();
    await expect(page.getByText(/Brouillon enregistré/).first()).toBeVisible();

    // A second file added after the first was saved must not replace it (regression: Moodle replaces the whole set).
    await page.locator('input[type=file]').first().setInputFiles({ name: `annexe-${RUN}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Annexe ${RUN}\n`) });
    await expect(page.getByText(`annexe-${RUN}.txt`).first()).toBeVisible();
    await page.getByRole('button', { name: /^Enregistrer le brouillon$/ }).click();
    await expect(page.getByText(/Brouillon enregistré/).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(`audit-${RUN}.txt`).first()).toBeVisible();
    await expect(page.getByText(`annexe-${RUN}.txt`).first()).toBeVisible();

    await page.getByRole('button', { name: /^Remettre le devoir$/ }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog).toContainText(/Remettre le devoir/);
    await dialog.getByRole('button', { name: /^Remettre$/ }).click();
    await expectToast(page, /Devoir remis/);
    await expect(page.getByText(/^Remis$/).first()).toBeVisible();

    // After a reload the page is read-only and still says "Remis": it really reached the server.
    await page.reload();
    await expect(page.getByText(/^Remis$/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Remettre le devoir$/ })).toHaveCount(0);
    const token = await apiToken(me);
    const list = await call<{ name: string; courseTitle?: string; submission: { state: string } | null }[]>('GET', '/assignments', { token });
    const ihm = list.body.find((a) => /TP1/.test(a.name) && a.submission?.state === 'SUBMITTED') as
      | { submission: { files: { filename: string }[] } }
      | undefined;
    expect(ihm, JSON.stringify(list.body.map((a) => [a.name, a.submission?.state]))).toBeTruthy();
    // Both files reached Moodle.
    expect(ihm!.submission.files.map((f) => f.filename).sort()).toEqual([`annexe-${RUN}.txt`, `audit-${RUN}.txt`]);
  });

  test('take a quiz: answer every question, finish, see the grade', async ({ page }) => {
    const me = await getFreshStudent();
    await login(page, me);
    await nav(page, /^Quiz/).click();
    await page.getByRole('main').getByRole('link', { name: /Heuristiques de Nielsen/ }).click();
    // Web has no offline mode, so "Commencer" should be offered straight away; tolerate the prepare step meanwhile.
    const prepare = page.getByRole('button', { name: /^Préparer pour le hors ligne$/ });
    const start = page.getByRole('button', { name: /^(Commencer|Reprendre|Nouvelle tentative)$/ });
    await expect(prepare.or(start).first()).toBeVisible();
    if (await prepare.isVisible()) await prepare.click();
    await start.click();

    const player = page.getByRole('region', { name: /Questions du quiz/ }).or(page.getByRole('main'));
    for (let i = 0; i < 10; i++) {
      // First choice of the current question (radio for true/false and single-answer multichoice).
      const radio = player.getByRole('radio').first();
      await expect(radio).toBeVisible();
      await radio.check();
      const next = page.getByRole('button', { name: /^Question suivante$/ });
      if (!(await next.isVisible()) || (await next.isDisabled())) break;
      await next.click();
    }
    await page.getByRole('button', { name: /^Terminer et envoyer$/ }).first().click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog).toContainText(/Toutes les questions ont une réponse/);
    await dialog.getByRole('button', { name: /^Terminer et envoyer$/ }).click();
    await expectToast(page, /Quiz envoyé/);
    await expect(page.getByText(/Note\s*:\s*\d+([.,]\d+)?\s*\/\s*10/).first()).toBeVisible({ timeout: 30_000 });
  });

  test('message my teacher, even with no previous conversation', async ({ page }) => {
    const me = await getFreshStudent();
    await login(page, me);
    await nav(page, /^Messages/).click();
    await page.getByRole('button', { name: /Nouveau message/ }).click();
    await page.getByRole('combobox', { name: /Rechercher une personne/ }).or(page.getByRole('searchbox', { name: /Rechercher une personne/ })).first().fill('Ngono');
    await page.getByRole('option', { name: /Paul Ngono/ }).or(page.getByRole('button', { name: /Paul Ngono/ })).first().click();

    const body = `Bonjour Monsieur, question sur le TP1 (${RUN})`;
    await page.getByRole('textbox', { name: /Écrire un message à Paul Ngono/ }).fill(body);
    await page.getByRole('button', { name: /^Envoyer$/ }).click();
    await expect(page.getByRole('log').getByText(body)).toBeVisible();
    await expect(page.getByRole('log').getByText(/^Envoyé$/).last()).toBeVisible({ timeout: 30_000 });

    // The teacher really received it.
    const t = await apiToken(ACCOUNTS.teacher);
    const conv = await call<{ otherName: string; lastMessage: { body: string } | null }[]>('GET', '/chat/conversations', { token: t });
    expect(conv.body.some((c) => c.lastMessage?.body === body && c.otherName === me.name)).toBe(true);
  });

  test('a new message from the teacher shows as unread until opened', async ({ page }) => {
    const me = await getFreshStudent();
    const myId = (await call<{ moodleUserId: number }>('GET', '/auth/me', { token: await apiToken(me) })).body.moodleUserId;
    const body = `Pensez à relire les consignes (${RUN})`;
    const sent = await call('POST', '/chat/messages', { token: await apiToken(ACCOUNTS.teacher), body: { recipientMoodleUserId: myId, body } });
    expect(sent.status).toBeLessThan(300);

    await login(page, me);
    await expect(nav(page, /^Messages\s*,\s*\d+ non lus?$/)).toBeVisible({ timeout: 30_000 });
    await nav(page, /^Messages/).click();
    await page.getByRole('main').getByRole('link', { name: /Paul Ngono/ }).first().click();
    await expect(page.getByRole('log').getByText(body)).toBeVisible();
    await expect(nav(page, /^Messages$/)).toBeVisible({ timeout: 15_000 });
  });

  test('grades, calendar (add, edit, delete a personal event), media library', async ({ page }) => {
    await login(page, ACCOUNTS.student);
    await nav(page, /^Notes/).click();
    await expect(page.getByRole('main').getByText(/Interaction Homme-Machine|Génie Logiciel/).first()).toBeVisible();

    await nav(page, /^Calendrier/).click();
    await page.getByRole('button', { name: /^Nouvel événement$/ }).click();
    const form = page.getByRole('dialog');
    const title = `Révision IHM ${RUN}`;
    await form.getByLabel(/^Titre/).fill(title);
    await form.getByRole('button', { name: /^Enregistrer$/ }).click();
    await expectToast(page, /Événement ajouté/);

    // Edit then delete it from the list view.
    const listView = page.getByRole('radio', { name: /^Liste$/ }).or(page.getByRole('tab', { name: /^Liste$/ }));
    if (await listView.count()) await listView.first().click();
    await page.getByRole('main').getByText(title).first().click();
    await page.getByRole('button', { name: /^Modifier$/ }).click();
    await page.getByRole('dialog').getByLabel(/^Titre/).fill(`${title} (modifié)`);
    await page.getByRole('dialog').getByRole('button', { name: /^Enregistrer$/ }).click();
    await expectToast(page, /Événement modifié/);
    await page.getByRole('main').getByText(`${title} (modifié)`).first().click();
    await page.getByRole('button', { name: /^Supprimer$/ }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /^Supprimer$/ }).click();
    await expectToast(page, /Événement supprimé/);
    await expect(page.getByRole('main').getByText(`${title} (modifié)`)).toHaveCount(0);

    await nav(page, /^Médiathèque/).click();
    await expect(page.getByRole('main').getByRole('button', { name: /resource1\.txt/ }).first()).toBeVisible();
    // Moodle "page" modules are read from the course, not listed as meaningless index.html files.
    await expect(page.getByRole('main').getByText('index.html')).toHaveCount(0);
  });

  test('settings: dark theme and English apply at once and persist; sign out', async ({ page }) => {
    await login(page, ACCOUNTS.student);
    await nav(page, /^Paramètres/).click();
    await page.getByRole('radio', { name: /^Sombre$/ }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByLabel(/Langue de l’interface/).selectOption({ label: 'English' }).catch(async () => {
      await page.getByRole('radio', { name: /English/ }).click();
    });
    await expect(nav(page, /^Settings/)).toBeVisible();
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(nav(page, /^Settings/)).toBeVisible();

    // Back to French + light so other tests see the defaults.
    await page.getByLabel(/Interface language/).selectOption({ label: 'Français' }).catch(async () => {
      await page.getByRole('radio', { name: /Français/ }).click();
    });
    await page.getByRole('radio', { name: /^Clair$/ }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await page.getByRole('button', { name: /^Se déconnecter$/ }).first().click();
    await expect(page).toHaveURL(/\/login/);
  });

  test('a student cannot open the admin console', async ({ page }) => {
    await login(page, ACCOUNTS.student);
    await expect(nav(page, /^Administration/)).toHaveCount(0);
    await page.goto('/admin');
    await expect(page.getByRole('main')).toContainText(/accès|autoris|réservé/i);
  });
});
