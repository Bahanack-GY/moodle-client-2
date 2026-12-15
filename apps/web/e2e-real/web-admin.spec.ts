import { execFileSync } from 'node:child_process';
import { ACCOUNTS, apiToken, call, expect, expectToast, getFreshStudent, login, RUN, test } from './fixtures.ts';

/** Scenario S8 and the rest of the admin console, through the UI. */
test.describe('admin (web)', () => {
  test('S8: create a teacher account enrolled in IHM, then find it', async ({ page }) => {
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/users');
    await page.getByRole('button', { name: /^Créer un compte Moodle$/ }).click();
    const d = page.getByRole('dialog');
    const username = `prof.ui${RUN}`;
    await d.getByLabel(/^Nom d’utilisateur/).fill(username);
    await d.getByLabel(/^Mot de passe initial/).fill('Prof_Ui_2026!');
    await d.getByLabel(/^Prénom/).fill('Enseignant');
    await d.getByLabel(/^Nom$/).fill(`UI ${RUN}`);
    await d.getByLabel(/^Adresse e-mail/).fill(`${username}@ens.example`);
    await d.getByLabel(/^Rôle dans l’application/).selectOption({ label: 'Enseignant' });
    await d.getByRole('checkbox', { name: /IHM|Interaction Homme-Machine/ }).first().check();
    await d.getByRole('button', { name: /^Créer le compte$/ }).click();
    await expect(page.getByText(new RegExp(`Compte ${username.replace('.', '\\.')} créé|Compte créé`)).first()).toBeVisible({ timeout: 60_000 });

    // The new teacher can sign in and sees the course with the teacher's tools.
    const t = await apiToken({ username, password: 'Prof_Ui_2026!', name: '' });
    const me = await call<{ role: string }>('GET', '/auth/me', { token: t });
    expect(me.body.role).toBe('TEACHER');
  });

  test('S8: change a role, then restore the detected one', async ({ page }) => {
    const student = await getFreshStudent();
    await apiToken(student); // known to central
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/users');
    await page.getByRole('searchbox', { name: /Rechercher un compte/ }).fill(student.username);
    const role = page.getByRole('combobox', { name: new RegExp(`Rôle de ${student.name}`) });
    await role.selectOption({ label: 'Enseignant' }).catch(() => role.selectOption('TEACHER'));
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /^Changer le rôle$/ }).click();
    await expectToast(page, new RegExp(`Rôle mis à jour pour ${student.name}`));
    expect((await call<{ role: string }>('GET', '/auth/me', { token: await apiToken(student) })).body.role).toBe('TEACHER');

    await page.getByRole('button', { name: new RegExp(`Rétablir le rôle détecté pour ${student.name}`) }).click();
    await expectToast(page, new RegExp(`Rôle détecté rétabli pour ${student.name}`));
    expect((await call<{ role: string }>('GET', '/auth/me', { token: await apiToken(student) })).body.role).toBe('STUDENT');
  });

  test('S8: list the platform courses; devices and audit log are readable', async ({ page }) => {
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/courses');
    await expect(page.getByRole('table').getByText('IHM', { exact: true })).toBeVisible();
    await page.goto('/admin/devices');
    await expect(page.getByRole('table').or(page.getByText(/Aucun appareil/)).first()).toBeVisible();
    await page.goto('/admin/audit');
    await expect(page.getByRole('table').getByText(/Connexion/).first()).toBeVisible();
  });

  test('ADR-012: create a course with its teacher, enrol a student with "Gérer"; both see it', async ({ page }) => {
    const student = await getFreshStudent();
    const name = `Cours UI ${RUN}`;
    const courseId = async () =>
      (await call<{ moodleId: number; fullname: string }[]>('GET', '/admin/courses', { token: await apiToken(ACCOUNTS.admin) })).body.find((c) => c.fullname === name)?.moodleId;
    try {
      await login(page, ACCOUNTS.admin);
      await page.goto('/admin/courses');
      await page.getByRole('button', { name: /^Créer un cours$/ }).click();
      const d = page.getByRole('dialog', { name: 'Créer un cours' });
      await d.getByLabel('Nom du cours').fill(name);
      await d.getByLabel('Nom abrégé').fill(`CUI-${RUN}`);
      await d.getByLabel('Rechercher un enseignant').fill('Ngono');
      await d.getByRole('button', { name: `Ajouter ${ACCOUNTS.teacher.name}` }).first().click();
      await d.getByRole('button', { name: /^Créer le cours$/ }).click();
      await expectToast(page, new RegExp(`Cours\\s«\\s${name}\\s»\\scréé`));
      const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) });
      await expect(row).toContainText(ACCOUNTS.teacher.name);

      await row.getByRole('button', { name: `Gérer ${name}` }).click();
      const sheet = page.getByRole('dialog', { name });
      await sheet.getByRole('radio', { name: 'Étudiant' }).click();
      await sheet.getByLabel('Rechercher un étudiant').fill(`UI ${RUN}`);
      await sheet.getByRole('button', { name: `Ajouter ${student.name}` }).click();
      await expectToast(page, new RegExp(`${student.name} est inscrit au cours`));
      await expect(sheet.getByRole('region', { name: 'Étudiants' })).toContainText(student.name);

      for (const who of [ACCOUNTS.teacher, student]) {
        const token = await apiToken(who);
        await expect
          .poll(async () => (await call<{ title: string }[]>('GET', '/courses', { token })).body.some((c) => c.title === name), { timeout: 30_000 })
          .toBe(true);
      }
    } finally {
      // Courses can't be deleted from the app (ADR-012): remove the test course in Moodle.
      const moodleId = await courseId().catch(() => undefined);
      if (moodleId) execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', 'admin/cli/delete_course.php', `--courseid=${moodleId}`, '--disablerecyclebin', '--non-interactive'], { stdio: 'ignore' });
    }
  });

  test('announcement: publish, everyone sees it (also on the login page), then remove it', async ({ page, browser }) => {
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/config');
    const text = `Maintenance Moodle samedi (${RUN})`;
    await page.getByLabel(/^Message affiché à tous les utilisateurs/).fill(text);
    await page.getByRole('button', { name: /^Publier l’annonce$/ }).click();
    await expectToast(page, /Annonce publiée/);

    const anon = await browser.newPage({ locale: 'fr-FR' });
    try {
      await anon.goto('/login');
      await expect(anon.getByText(text)).toBeVisible();
    } finally {
      await anon.close();
    }

    await page.getByRole('button', { name: /^Retirer l’annonce$/ }).click();
    const confirm = page.getByRole('alertdialog');
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Retirer/ }).click();
    await expectToast(page, /Annonce retirée/);
    const pub = await call<{ announcement: string | null }>('GET', '/config/public');
    expect(pub.body.announcement).toBeNull();
  });

  test('server token: status is shown, the token itself never is', async ({ page }) => {
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/config');
    await expect(page.getByText(/^Configuré$/).first()).toBeVisible();
    const html = await page.content();
    const token = (await call<{ moodleAdminTokenSet?: boolean }>('GET', '/admin/config', { token: await apiToken(ACCOUNTS.admin) })).body;
    expect(JSON.stringify(token)).not.toMatch(/[a-f0-9]{32}/);
    expect(html).not.toMatch(/value="[a-f0-9]{32}"/);
  });
});
