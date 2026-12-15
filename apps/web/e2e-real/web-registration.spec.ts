import { execFileSync } from 'node:child_process';
import { ACCOUNTS, apiToken, call, expect, expectToast, login, RUN, test } from './fixtures.ts';

/**
 * Self-registration (ADR-013) through the real UI: a student signs up and asks
 * to join a course, the teacher accepts it; a teacher applies with documents,
 * the SUPERADMIN checks them and approves.
 * Central must allow a few sign-ups per run (REGISTRATION_RATE_LIMIT_PER_HOUR).
 */
const COURSE = `Cours inscription UI ${RUN}`;
const STUDENT = { username: `etu.signup${RUN}`, password: 'Signup_Ui_2026!', name: `Nadia Signup${RUN}` };
const TEACHER = { username: `ens.signup${RUN}`, password: 'Signup_Ens_2026!', name: `Odile Candidate${RUN}` };
let courseId: number | undefined;

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.describe('self-registration (web)', () => {
  test.beforeAll(async () => {
    const admin = await apiToken(ACCOUNTS.admin);
    await call('PATCH', '/admin/config', { token: admin, body: { studentSignupOpen: true, teacherApplicationsOpen: true } });
    const cats = await call<{ id: number }[]>('GET', '/admin/course-categories', { token: admin });
    const people = await call<{ username: string; moodleUserId: number }[]>('GET', '/admin/moodle-users?q=ngono', { token: admin });
    const ngono = people.body.find((p) => p.username === 'prof.ngono')!;
    const r = await call<{ course: { moodleId: number } }>('POST', '/admin/courses', {
      token: admin,
      body: { fullname: COURSE, shortname: `REGUI-${RUN}`, categoryId: cats.body[0]!.id, teacherMoodleUserIds: [ngono.moodleUserId] },
    });
    expect(r.status).toBe(201);
    courseId = r.body.course.moodleId;
    // The catalogue is cached up to 60 s on central: wait until it lists the course.
    const st = await apiToken(ACCOUNTS.student);
    await expect
      .poll(async () => (await call<{ moodleId: number }[]>('GET', '/catalogue/courses', { token: st })).body.some((c) => c.moodleId === courseId), {
        timeout: 75_000,
        intervals: [2_000],
      })
      .toBe(true);
  });

  test.afterAll(async () => {
    try {
      if (courseId) {
        execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', 'admin/cli/delete_course.php', `--courseid=${courseId}`, '--disablerecyclebin', '--non-interactive'], { stdio: 'ignore' });
      }
      const php = `define('CLI_SCRIPT', true); require 'config.php'; require_once $CFG->dirroot . '/user/lib.php';
foreach (['${STUDENT.username}', '${TEACHER.username}'] as $u) { $x = $DB->get_record('user', ['username' => $u, 'deleted' => 0]); if ($x) { delete_user($x); } }`;
      execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', '-r', php], { stdio: 'ignore' });
    } catch {
      // Cleanup only.
    }
  });

  test('a student signs up, asks to join a course; the teacher accepts; the student sees it', async ({ page, browser }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Créer un compte' }).click();
    await page.getByRole('link', { name: /Je suis étudiant/ }).click();
    await page.getByLabel('Prénom', { exact: true }).fill('Nadia');
    await page.getByLabel('Nom', { exact: true }).fill(`Signup${RUN}`);
    await page.getByLabel('Adresse e-mail').fill(`${STUDENT.username}@example.cm`);
    await page.getByLabel('Nom d’utilisateur', { exact: true }).fill(STUDENT.username);
    await page.getByLabel('Mot de passe', { exact: true }).fill(STUDENT.password);
    await page.getByLabel('Confirmer le mot de passe').fill(STUDENT.password);
    await page.getByRole('button', { name: 'Créer mon compte' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Catalogue des cours' })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('searchbox', { name: 'Filtrer le catalogue' }).fill(RUN);
    await page.getByRole('button', { name: `Demander l’inscription à ${COURSE}` }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Message à l’enseignant (facultatif)').fill('GI 3e année');
    await d.getByRole('button', { name: 'Envoyer la demande' }).click();
    await expectToast(page, new RegExp(`Demande envoyée pour ${COURSE}`));
    await expect(page.getByRole('button', { name: `Annuler la demande pour ${COURSE}` })).toBeVisible();

    // The teacher accepts from the course page.
    const ctx = await browser.newContext();
    const tp = await ctx.newPage();
    await login(tp, ACCOUNTS.teacher);
    await tp.goto('/courses');
    await tp.getByRole('link', { name: new RegExp(COURSE) }).first().click({ timeout: 45_000 }).catch(async () => {
      // The mirror may need a moment to list the brand-new course.
      await tp.reload();
      await tp.getByRole('link', { name: new RegExp(COURSE) }).first().click({ timeout: 45_000 });
    });
    await tp.getByRole('tab', { name: /Demandes d’inscription \(1\)/ }).click();
    await expect(tp.getByText('GI 3e année')).toBeVisible();
    await tp.getByRole('button', { name: `Accepter ${STUDENT.name}` }).click();
    await expectToast(tp, new RegExp(`${STUDENT.name} est inscrit au cours`));
    await ctx.close();

    // The student now has the course.
    await expect
      .poll(async () => {
        await page.goto('/courses');
        return page.getByText(COURSE).first().waitFor({ timeout: 8_000 }).then(() => true, () => false);
      }, { timeout: 90_000, intervals: [1_000] })
      .toBe(true);
  });

  test('a teacher applies with documents; the superadmin checks them and approves', async ({ page }) => {
    await page.goto('/register');
    await page.getByRole('link', { name: /Je suis enseignant/ }).click();
    await page.getByLabel('Prénom', { exact: true }).fill('Odile');
    await page.getByLabel('Nom', { exact: true }).fill(`Candidate${RUN}`);
    await page.getByLabel('Adresse e-mail').fill(`${TEACHER.username}@example.cm`);
    await page.getByLabel('Téléphone').fill('+237 6 70 00 00 01');
    await page.getByLabel('Nom d’utilisateur', { exact: true }).fill(TEACHER.username);
    await page.getByLabel('Mot de passe', { exact: true }).fill(TEACHER.password);
    await page.getByLabel('Confirmer le mot de passe').fill(TEACHER.password);
    await page.getByLabel('Établissement ou département').fill('ENSPY — test UI');
    await page.getByLabel('Matières enseignées').fill('Tests');
    const files = page.locator('input[type="file"]');
    await files.nth(0).setInputFiles({ name: 'cni.png', mimeType: 'image/png', buffer: PNG });
    await files.nth(1).setInputFiles({ name: 'diplome.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByText('cni.png')).toBeVisible();
    await page.getByRole('button', { name: 'Envoyer ma candidature' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Demande envoyée' })).toBeVisible({ timeout: 30_000 });

    // Logging in before the decision explains why.
    await page.goto('/login');
    await page.getByLabel(/^Nom d.utilisateur$/).fill(TEACHER.username);
    await page.getByLabel(/^Mot de passe$/).fill(TEACHER.password);
    await page.getByRole('button', { name: /^Se connecter$/ }).click();
    await expect(page.getByText(/en cours d’examen/)).toBeVisible();

    // The superadmin reviews and approves.
    await login(page, ACCOUNTS.admin);
    await page.goto('/admin/teacher-applications');
    await page.getByRole('link', { name: `Examiner la demande de ${TEACHER.name}` }).first().click();
    await page.getByRole('button', { name: 'Afficher cni.png' }).click();
    await expect(page.getByRole('img', { name: /cni\.png/ })).toBeVisible();
    await page.getByRole('button', { name: 'Afficher diplome.pdf' }).click();
    await expect(page.locator('iframe[title*="diplome.pdf"]')).toBeVisible();
    await page.getByRole('button', { name: 'Approuver' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approuver et créer le compte' }).click();
    await expectToast(page, new RegExp(`Compte enseignant ${TEACHER.username.replace('.', '\\.')} créé`));
    await expect(page.getByText('Documents supprimés après la décision.')).toBeVisible();

    const me = await call<{ role: string }>('GET', '/auth/me', { token: await apiToken({ ...TEACHER }) });
    expect(me.body.role).toBe('TEACHER');
  });
});
