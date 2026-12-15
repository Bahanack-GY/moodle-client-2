import { ACCOUNTS, call, expect, login, RUN, test } from './fixtures.ts';

/**
 * A real video call between two browsers (ADR-010): the student calls the
 * teacher from their conversation, the teacher answers from the incoming-call
 * notice, they share a screen and a file, and the call leaves its line in the
 * thread. Real central + LiveKit; Chromium's fake camera, microphone and screen.
 */
const FAKE_MEDIA = [
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--auto-select-desktop-capture-source=Entire screen',
  '--auto-accept-this-tab-capture',
];
test.use({ launchOptions: { args: FAKE_MEDIA }, permissions: ['camera', 'microphone'] });

async function moodleId(a: { username: string; password: string }): Promise<number> {
  const r = await call<{ user: { moodleUserId: number } }>('POST', '/auth/login', { body: { username: a.username, password: a.password } });
  if (r.status !== 200) throw new Error(`login ${a.username}: ${r.status}`);
  return r.body.user.moodleUserId;
}

test.describe('calls (web)', () => {
  test('student video-calls the teacher: answer, share screen and a file, hang up, call line in the thread', async ({ page, browser }) => {
    test.setTimeout(180_000);
    const [sid, tid] = await Promise.all([moodleId(ACCOUNTS.student), moodleId(ACCOUNTS.teacher)]);
    const thread = `/messages/${encodeURIComponent(`dm:${Math.min(sid, tid)}:${Math.max(sid, tid)}`)}`;

    // The teacher signs in first: the realtime inbox connects shortly after sign-in.
    const teacherCtx = await browser.newContext({ permissions: ['camera', 'microphone'], locale: 'fr-FR', timezoneId: 'Africa/Douala', viewport: { width: 1366, height: 860 } });
    const teacher = await teacherCtx.newPage();
    const teacherErrors: string[] = [];
    teacher.on('pageerror', (e) => teacherErrors.push(e.message));
    // The app asks /calls/current right after its inbox connects (about 10 s after sign-in).
    const teacherInbox = teacher.waitForResponse((r) => r.url().endsWith('/calls/current'), { timeout: 60_000 });
    await login(teacher, ACCOUNTS.teacher);

    await login(page, ACCOUNTS.student);
    await page.goto(thread);
    const callBtn = page.getByRole('button', { name: 'Appel vidéo avec Paul Ngono' });
    await expect(callBtn).toBeVisible();
    await expect(callBtn).not.toHaveAttribute('aria-disabled', 'true');
    await teacherInbox;

    await callBtn.click();
    const studentCall = page.getByRole('dialog', { name: 'Appel vidéo avec Paul Ngono' });
    await expect(studentCall).toBeVisible();
    await expect(studentCall.getByText(/Ça sonne/).first()).toBeVisible();

    // The teacher, wherever they are in the app, is rung and answers.
    const ring = teacher.getByRole('alertdialog', { name: 'Appel vidéo entrant' });
    await expect(ring).toBeVisible({ timeout: 25_000 });
    await expect(ring).toHaveAccessibleDescription('Aïcha Mbarga vous appelle');
    await ring.getByRole('button', { name: /^Accepter/ }).click();
    const teacherCall = teacher.getByRole('dialog', { name: 'Appel vidéo avec Aïcha Mbarga' });
    await expect(teacherCall).toBeVisible();

    // Connected on both sides: the call timer runs and each sees the other's camera.
    await expect(studentCall.getByRole('timer', { name: 'Durée de l’appel' })).toBeVisible({ timeout: 30_000 });
    await expect(teacherCall.getByRole('timer', { name: 'Durée de l’appel' })).toBeVisible({ timeout: 30_000 });
    await expect(studentCall.getByLabel('Caméra de Paul Ngono')).toBeVisible({ timeout: 20_000 });
    await expect(teacherCall.getByLabel('Caméra de Aïcha Mbarga')).toBeVisible({ timeout: 20_000 });
    // Connection-quality indicator.
    await expect(studentCall.getByText(/^Connexion\s: /).first()).toBeAttached();

    // Mute / unmute is a pressed toggle.
    const controls = studentCall.getByRole('toolbar', { name: 'Commandes de l’appel' });
    await controls.getByRole('button', { name: 'Couper le micro' }).click();
    await expect(controls.getByRole('button', { name: 'Réactiver le micro' })).toHaveAttribute('aria-pressed', 'true');
    await controls.getByRole('button', { name: 'Réactiver le micro' }).click();

    // Screen share: on, seen by the teacher, then off.
    await controls.getByRole('button', { name: 'Partager l’écran' }).click();
    await expect(controls.getByRole('button', { name: 'Arrêter le partage d’écran' })).toHaveAttribute('aria-pressed', 'true');
    await expect(teacherCall.getByLabel('Écran partagé par Aïcha Mbarga')).toBeVisible({ timeout: 20_000 });
    await controls.getByRole('button', { name: 'Arrêter le partage d’écran' }).click();
    await expect(controls.getByRole('button', { name: 'Partager l’écran' })).toBeVisible();

    // A file shared during the call reaches the teacher and lands in the conversation.
    const fileName = `plan-${RUN}.txt`;
    await controls.getByRole('button', { name: /^Fichiers partagés/ }).click();
    const panel = studentCall.getByRole('complementary', { name: 'Fichiers de l’appel' });
    await expect(panel).toBeVisible();
    await panel.locator('input[type=file]').setInputFiles({ name: fileName, mimeType: 'text/plain', buffer: Buffer.from(`Plan de la soutenance ${RUN}\n`) });
    await expect(panel.getByText(fileName)).toBeVisible();
    await expect(teacher.locator('[data-sonner-toast]').filter({ hasText: `Aïcha Mbarga a partagé ${fileName}` }).first()).toBeVisible({ timeout: 15_000 });
    await teacherCall.getByRole('toolbar', { name: 'Commandes de l’appel' }).getByRole('button', { name: /^Fichiers partagés/ }).click();
    await expect(teacherCall.getByRole('button', { name: `Télécharger ${fileName}` })).toBeVisible();

    // Minimise: the call keeps going in a floating window while the student moves around.
    await page.keyboard.press('Escape');
    const mini = page.getByRole('region', { name: 'Appel vidéo avec Paul Ngono' });
    await expect(mini).toBeVisible();
    await expect(mini.getByRole('timer')).toBeVisible();
    await mini.getByRole('button', { name: 'Agrandir l’appel' }).click();
    await expect(studentCall).toBeVisible();

    // Hang up: both windows close, and both threads show the call line and the file.
    await page.waitForTimeout(1500);
    await controls.getByRole('button', { name: 'Raccrocher' }).click();
    await expect(studentCall).toBeHidden({ timeout: 15_000 });
    await expect(teacherCall).toBeHidden({ timeout: 20_000 });

    const studentLog = page.getByRole('log', { name: /Messages avec Paul Ngono/ });
    await expect(studentLog.getByText(/^Appel vidéo\s·\s\d+\s(s|min)$/).last()).toBeVisible({ timeout: 20_000 });
    await expect(studentLog.getByText(fileName)).toBeVisible();

    await teacher.goto(thread);
    const teacherLog = teacher.getByRole('log', { name: /Messages avec Aïcha Mbarga/ });
    await expect(teacherLog.getByText(/^Appel vidéo\s·\s\d+\s(s|min)$/).last()).toBeVisible();
    await expect(teacherLog.getByText(fileName)).toBeVisible();
    await expect(teacherLog.getByRole('button', { name: `Télécharger ${fileName}` })).toBeVisible();

    expect(teacherErrors, teacherErrors.join('\n')).toEqual([]);
    await teacherCtx.close();
  });
});
