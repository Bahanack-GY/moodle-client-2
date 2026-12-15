import { ACCOUNTS, apiToken, call, expect, expectToast, getFreshStudent, login, nav, RUN, test } from './fixtures.ts';

type Assignment = { id: string; name: string; courseId: string; submission: { state: string; grade?: number | null } | null };

/** Makes sure this run's student has handed in IHM TP1, so there is something to grade. */
async function submittedByFreshStudent() {
  const me = await getFreshStudent();
  const token = await apiToken(me);
  const list = await call<Assignment[]>('GET', '/assignments', { token });
  const courses = await call<{ id: string; shortName: string }[]>('GET', '/courses', { token });
  const ihm = courses.body.find((c) => c.shortName === 'IHM')!;
  const tp1 = list.body.find((a) => a.courseId === ihm.id && /TP1/.test(a.name))!;
  if (tp1.submission?.state !== 'SUBMITTED') {
    const r = await call('PUT', `/assignments/${tp1.id}/submission`, { token, body: { submissionText: `<p>Remise ${RUN}</p>`, state: 'SUBMITTED' } });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  }
  return { me, token, assignmentId: tp1.id };
}

test.describe('teacher (web)', () => {
  test('grade a submission from the "À corriger" list; the student sees the grade', async ({ page }) => {
    const { me, token } = await submittedByFreshStudent();
    await login(page, ACCOUNTS.teacher);
    await nav(page, /^À corriger/).click();
    await page.getByRole('main').getByRole('link', { name: /Interaction Homme-Machine.*TP1/ }).click();

    // The new copy shows up once central has refreshed the teacher's view (a reload at most).
    const search = page.getByRole('searchbox', { name: /Rechercher un étudiant/ });
    const entry = page.getByRole('main').getByText(me.name).first();
    await expect(async () => {
      await search.fill(`UI ${RUN}`);
      if (!(await entry.isVisible())) {
        await page.reload();
        throw new Error('not listed yet');
      }
    }).toPass({ timeout: 60_000, intervals: [3_000] });
    await entry.click();
    await expect(page.getByText(`Remise ${RUN}`).or(page.getByText(/Ma réponse au TP1/)).first()).toBeVisible();

    await page.getByRole('textbox', { name: /^Note \/ \d+$/ }).fill('15');
    await page.getByLabel('Commentaire', { exact: true }).fill(`Bon travail (${RUN}).`);
    await page.getByRole('button', { name: /^Enregistrer$/ }).click();
    await expectToast(page, new RegExp(`Note enregistrée pour ${me.name}`));

    // The grade went through Moodle and back to the student.
    await expect
      .poll(async () => {
        const list = await call<Assignment[]>('GET', '/assignments', { token });
        return list.body.find((a) => /TP1/.test(a.name) && a.submission?.grade != null)?.submission?.grade ?? null;
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(15);
  });

  test('gradebook: students × assignments for a course, search, CSV export', async ({ page }) => {
    await login(page, ACCOUNTS.teacher);
    await nav(page, /^Notes/).click();
    const table = page.getByRole('table', { name: /Carnet de notes/ });
    await expect(table).toBeVisible();
    await expect(table.getByRole('rowheader', { name: 'Aïcha Mbarga' })).toBeVisible();
    await page.getByRole('searchbox', { name: /Rechercher un étudiant/ }).fill('Mbarga');
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Exporter CSV/ }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  });

  test('reply to a student from Messages', async ({ page }) => {
    await login(page, ACCOUNTS.teacher);
    await nav(page, /^Messages/).click();
    await page.getByRole('main').getByRole('link', { name: /Aïcha Mbarga/ }).first().click();
    const body = `Réponse de l’enseignant ${RUN}`;
    await page.getByRole('textbox', { name: /Écrire un message à Aïcha Mbarga/ }).fill(body);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('log').getByText(body)).toBeVisible();
    await expect(page.getByRole('log').getByText(/^Envoyé$/).last()).toBeVisible({ timeout: 30_000 });
  });

  test('a teacher does not see the admin console', async ({ page }) => {
    await login(page, ACCOUNTS.teacher);
    await expect(nav(page, /^Administration/)).toHaveCount(0);
  });
});
