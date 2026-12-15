// End-to-end check of teacher authoring (ADR-011) against the real Moodle,
// through central and the local_mcauthoring plugin:
//  - a teacher adds a section, a page, a link, a text, two files and a quiz;
//    renames, hides, edits the quiz; a student is refused all of it
//  - a student of the course sees the new content and takes the quiz (graded by Moodle)
//  - once attempted, the quiz's questions are locked (settings still editable)
//  - the desktop's local backend relays authoring to central and syncs the result
// Prereqs: stack up + moodle:setup (installs the plugin) + central (E2E_CENTRAL, default :5000).
// Everything it creates is named "ZZ E2E ..." and deleted at the end.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { startLocalBackend } = await import(pathToFileURL(path.join(root, 'apps/desktop/dist/local-backend.js')).href);
const { memorySecretBox } = await import(pathToFileURL(path.join(root, 'apps/desktop/dist/crypto/secret-box.js')).href);

const CENTRAL = process.env.E2E_CENTRAL ?? 'http://localhost:5000';
const API = `${CENTRAL}/api/v1`;
const RUN = Math.random().toString(36).slice(2, 7);
const TEACHER = { username: 'prof.ngono', password: 'Prof_Dev_2026!' };

let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); } catch (err) { failures++; console.log(`  ✖ ${name}\n      ${String(err?.stack ?? err).split('\n').slice(0, 4).join('\n      ')}`); }
}
async function call(base, method, p, { token, body, form } = {}) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const central = (m, p, o) => call(API, m, p, o);
const ok = (r, status = 200) => assert.equal(r.status, status, JSON.stringify(r.body));
const allModules = (course) => course.sections.flatMap((s) => s.modules.map((m) => ({ ...m, section: s })));

const quizDraft = (extra = {}) => ({
  name: `ZZ E2E Quiz ${RUN}`,
  intro: 'Deux questions pour vérifier la création de quiz.',
  timeOpen: null, timeClose: null, timeLimitMin: 0, attempts: 0, maxGrade: 10, visible: true,
  questions: [
    { type: 'truefalse', text: 'Moodle est un LMS.', mark: 1, trueIsCorrect: true, answers: [] },
    { type: 'shortanswer', text: 'Nom de la plateforme (un mot)', mark: 1, answers: [{ text: 'Moodle', correct: true }] },
  ],
  ...extra,
});

console.log('Teacher authoring e2e');
const s = { created: [] };
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-authoring-e2e-'));
let app;
try {
  await step('setup: teacher logs in, a fresh student is enrolled in IHM', async () => {
    s.teacher = (await central('POST', '/auth/login', { body: TEACHER })).body.accessToken;
    const admin = (await central('POST', '/auth/login', { body: { username: 'admin', password: 'Moodle_Dev_2026!' } })).body.accessToken;
    const ihmAdmin = (await central('GET', '/admin/courses', { token: admin })).body.find((c) => c.shortname === 'IHM');
    s.studentCred = { username: `etu.auth${RUN}`, password: 'Etu_Auth_2026!' };
    ok(await central('POST', '/admin/moodle-users', { token: admin,
      body: { ...s.studentCred, firstname: 'Auteur', lastname: `E2E ${RUN}`, email: `etu.auth${RUN}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: [ihmAdmin.moodleId] } }), 201);
    s.student = (await central('POST', '/auth/login', { body: s.studentCred })).body.accessToken;
    s.ihm = (await central('GET', '/courses', { token: s.teacher })).body.find((c) => c.shortName === 'IHM');
    assert.ok(s.ihm, 'teacher has IHM');
  });

  await step('the plugin is available; the course says the teacher can edit it, not the student', async () => {
    const st = await central('GET', '/authoring/status', { token: s.teacher });
    ok(st);
    assert.equal(st.body.available, true, 'local_mcauthoring must be installed (pnpm moodle:plugin)');
    assert.equal((await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body.canEdit, true);
    const sc = (await central('GET', '/courses', { token: s.student })).body.find((c) => c.shortName === 'IHM');
    assert.equal((await central('GET', `/courses/${sc.id}`, { token: s.student })).body.canEdit, false);
  });

  await step('teacher adds a section; it shows at once in the course', async () => {
    const r = await central('POST', `/authoring/courses/${s.ihm.id}/sections`, { token: s.teacher, body: { name: `ZZ E2E section ${RUN}` } });
    ok(r, 201);
    const course = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    s.section = course.sections.find((x) => x.name === `ZZ E2E section ${RUN}`);
    assert.ok(s.section, 'new section mirrored');
    ok(await central('PATCH', `/authoring/sections/${s.section.id}`, { token: s.teacher, body: { name: `ZZ E2E section ${RUN} bis` } }));
    const again = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    assert.ok(again.sections.some((x) => x.id === s.section.id && x.name === `ZZ E2E section ${RUN} bis`), 'renamed');
  });

  await step('teacher adds a page, a link, a text and two files to the section', async () => {
    const add = (body) => central('POST', `/authoring/courses/${s.ihm.id}/contents`, { token: s.teacher, body: { sectionId: s.section.id, ...body } });
    ok(await add({ type: 'page', name: `ZZ E2E page ${RUN}`, content: 'Première ligne\n\nDeuxième paragraphe <b>pas du HTML</b>' }), 201);
    ok(await add({ type: 'url', name: `ZZ E2E lien ${RUN}`, url: 'https://moodle.org' }), 201);
    ok(await add({ type: 'label', content: `ZZ E2E annonce ${RUN}` }), 201);
    const form = new FormData();
    form.set('sectionId', s.section.id);
    form.append('files', new Blob(['Bonjour depuis le test'], { type: 'text/plain' }), `zz-e2e-notes-${RUN}.txt`);
    form.append('files', new Blob(['%PDF-1.4\n%fake'], { type: 'application/pdf' }), `zz-e2e-énoncé-${RUN}.pdf`);
    ok(await central('POST', `/authoring/courses/${s.ihm.id}/files`, { token: s.teacher, form }), 201);

    const course = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    const mods = course.sections.find((x) => x.id === s.section.id).modules;
    const by = (type) => mods.filter((m) => m.modType === type);
    assert.equal(by('page').length, 1);
    assert.ok(by('page')[0].files.some((f) => /\.html?$/.test(f.filename)), 'page content is mirrored as its index.html');
    assert.equal(by('url')[0].externalUrl, 'https://moodle.org');
    assert.match(by('label')[0].description ?? '', new RegExp(`ZZ E2E annonce ${RUN}`));
    assert.deepEqual(by('resource').map((m) => m.name).sort(), [`zz-e2e-notes-${RUN}`, `zz-e2e-énoncé-${RUN}`].sort(), 'one resource per file, accents kept');
    s.mods = Object.fromEntries(['page', 'url', 'label'].map((t) => [t, by(t)[0]]));
  });

  await step('rename and hide / show a module; invalid input is refused', async () => {
    ok(await central('PATCH', `/authoring/modules/${s.mods.url.id}`, { token: s.teacher, body: { name: `ZZ E2E lien ${RUN} renommé`, visible: false } }));
    const m = allModules((await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body).find((x) => x.id === s.mods.url.id);
    assert.equal(m.name, `ZZ E2E lien ${RUN} renommé`);
    assert.equal(m.visible, false);
    const bad = await central('POST', `/authoring/courses/${s.ihm.id}/contents`, { token: s.teacher, body: { sectionId: s.section.id, type: 'url', name: 'x', url: 'javascript:alert(1)' } });
    assert.equal(bad.status, 400);
    const badQuiz = await central('POST', `/authoring/courses/${s.ihm.id}/quizzes`, { token: s.teacher, body: { ...quizDraft({ name: '' }), sectionId: s.section.id } });
    assert.equal(badQuiz.status, 400);
    assert.ok(badQuiz.body.details.includes('name'), JSON.stringify(badQuiz.body));
  });

  await step('teacher creates a quiz (true/false + short answer), reads it back and edits it', async () => {
    const r = await central('POST', `/authoring/courses/${s.ihm.id}/quizzes`, { token: s.teacher, body: { ...quizDraft(), sectionId: s.section.id } });
    ok(r, 201);
    const quizModule = allModules((await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body).find((m) => m.modType === 'quiz' && m.serverId === r.body.moodleId);
    assert.ok(quizModule, 'quiz mirrored');
    s.quizModule = quizModule;
    const ed = await central('GET', `/authoring/quizzes/${quizModule.id}`, { token: s.teacher });
    ok(ed);
    assert.equal(ed.body.locked, false);
    assert.deepEqual(ed.body.questions.map((q) => q.type), ['truefalse', 'shortanswer']);
    assert.equal(ed.body.questions[1].answers[0].text, 'Moodle');
    // Add a numerical and a multiple-choice question, then put them back to two.
    const more = { ...ed.body, questions: [...ed.body.questions,
      { type: 'numerical', text: '6 × 7 ?', mark: 1, answers: [{ text: '42', correct: true, tolerance: '0' }] },
      { type: 'multichoice', text: 'Langages du web', mark: 1, single: false, answers: [{ text: 'HTML', correct: true }, { text: 'CSS', correct: true }, { text: 'COBOL', correct: false }] }] };
    ok(await central('PUT', `/authoring/quizzes/${quizModule.id}`, { token: s.teacher, body: more }));
    const ed2 = (await central('GET', `/authoring/quizzes/${quizModule.id}`, { token: s.teacher })).body;
    assert.deepEqual(ed2.questions.map((q) => q.type), ['truefalse', 'shortanswer', 'numerical', 'multichoice']);
    assert.deepEqual(ed2.questions[3].answers.map((a) => a.correct), [true, true, false]);
    ok(await central('PUT', `/authoring/quizzes/${quizModule.id}`, { token: s.teacher, body: { ...ed2, questions: ed2.questions.slice(0, 2) } }));
  });

  await step('a student is refused every authoring route', async () => {
    assert.equal((await central('GET', '/authoring/status', { token: s.student })).status, 403);
    assert.equal((await central('POST', `/authoring/courses/${s.ihm.id}/sections`, { token: s.student, body: { name: 'x' } })).status, 403);
    assert.equal((await central('DELETE', `/authoring/modules/${s.mods.page.id}`, { token: s.student })).status, 403);
  });

  await step('the student sees the new content (not the hidden link) and takes the quiz: 10/10', async () => {
    const sc = (await central('GET', '/courses', { token: s.student })).body.find((c) => c.shortName === 'IHM');
    const course = (await central('GET', `/courses/${sc.id}`, { token: s.student })).body;
    const names = allModules(course).map((m) => m.name);
    assert.ok(names.includes(`ZZ E2E page ${RUN}`), 'page visible to the student');
    assert.ok(names.includes(`zz-e2e-notes-${RUN}`), 'file visible to the student');
    assert.ok(!names.some((n) => n.startsWith(`ZZ E2E lien ${RUN}`)), 'hidden link not shown to the student');
    const quiz = (await central('GET', '/quizzes', { token: s.student })).body.find((q) => q.name === `ZZ E2E Quiz ${RUN}`);
    assert.ok(quiz, 'quiz listed for the student');
    assert.equal(quiz.allowOffline, true, 'no time limit -> can be taken offline (ADR-006)');
    assert.equal(quiz.maxGrade, 10);
    const att = await central('POST', `/quizzes/${quiz.id}/attempts`, { token: s.student });
    ok(att, 201);
    assert.equal(att.body.pages.length, 2);
    const answers = att.body.pages.map((p) => {
      const name = p.html.match(/name="(q\d+:\d+_answer)"/)[1];
      return { name, value: p.type === 'truefalse' ? '1' : 'Moodle' };
    });
    ok(await central('PUT', `/quiz-attempts/${att.body.id}`, { token: s.student, body: { answers, finish: true } }));
    const done = (await central('GET', `/quizzes/${quiz.id}`, { token: s.student })).body;
    assert.equal(done.attempt.state, 'finished');
    assert.equal(done.attempt.grade, 10);
  });

  await step('once attempted, the quiz questions are locked; settings still change', async () => {
    const ed = (await central('GET', `/authoring/quizzes/${s.quizModule.id}`, { token: s.teacher })).body;
    assert.equal(ed.locked, true);
    ok(await central('PUT', `/authoring/quizzes/${s.quizModule.id}`, { token: s.teacher, body: { ...ed, name: `ZZ E2E Quiz ${RUN} v2`, questions: [] } }));
    const ed2 = (await central('GET', `/authoring/quizzes/${s.quizModule.id}`, { token: s.teacher })).body;
    assert.equal(ed2.name, `ZZ E2E Quiz ${RUN} v2`);
    assert.equal(ed2.questions.length, 2, 'questions kept');
  });

  await step('desktop: authoring is relayed to central and the local course updates at once', async () => {
    app = await startLocalBackend({
      port: 5198, rendererOrigin: 'http://localhost:5173', dataDir, centralUrl: API,
      secretBox: memorySecretBox(), deviceName: 'e2e-authoring', sync: { onlineIntervalMs: 60_000, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
    });
    const LOCAL = 'http://127.0.0.1:5198/api/v1';
    const local = (m, p, o) => call(LOCAL, m, p, o);
    const p = await local('POST', '/profiles', { body: TEACHER });
    ok(p, 201);
    const tok = (await local('POST', '/auth/login', { body: { profileId: p.body.id, password: TEACHER.password } })).body.accessToken;
    let course;
    for (let i = 0; i < 160 && !course?.sections?.some((x) => x.id === s.section.id); i++) {
      await new Promise((r) => setTimeout(r, 250));
      const ihm = (await local('GET', '/courses', { token: tok })).body?.find?.((c) => c.shortName === 'IHM');
      if (ihm) course = (await local('GET', `/courses/${ihm.id}`, { token: tok })).body;
    }
    assert.ok(course?.sections?.some((x) => x.id === s.section.id), 'section synced to the desktop');
    assert.equal(course.canEdit, true);
    ok(await local('GET', '/authoring/status', { token: tok }));
    const r = await local('POST', `/authoring/courses/${course.id}/contents`, { token: tok, body: { sectionId: s.section.id, type: 'label', content: `ZZ E2E bureau ${RUN}` } });
    ok(r, 201);
    const after = (await local('GET', `/courses/${course.id}`, { token: tok })).body;
    assert.ok(allModules(after).some((m) => (m.description ?? '').includes(`ZZ E2E bureau ${RUN}`)), 'new text already in the local database');
    const form = new FormData();
    form.set('sectionId', s.section.id);
    form.set('name', `ZZ E2E fichier bureau ${RUN}`);
    form.append('files', new Blob(['depuis le bureau'], { type: 'text/plain' }), 'bureau.txt');
    ok(await local('POST', `/authoring/courses/${course.id}/files`, { token: tok, form }), 201);
    const after2 = (await local('GET', `/courses/${course.id}`, { token: tok })).body;
    assert.ok(allModules(after2).some((m) => m.name === `ZZ E2E fichier bureau ${RUN}`), 'multipart relayed');
    const bad = await local('POST', `/authoring/courses/${course.id}/quizzes`, { token: tok, body: { ...quizDraft({ questions: [] }), sectionId: s.section.id } });
    assert.equal(bad.status, 400, 'central validation errors come back as they are');
    assert.ok(bad.body.details?.includes('questions'), JSON.stringify(bad.body));
  });
} finally {
  await step('cleanup: delete the test section with everything in it', async () => {
    if (!s.section) return;
    ok(await central('DELETE', `/authoring/sections/${s.section.id}`, { token: s.teacher }));
    const course = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    assert.ok(!course.sections.some((x) => x.id === s.section.id), 'section gone');
    const general = course.sections.find((x) => x.sectionIndex === 0);
    assert.equal((await central('DELETE', `/authoring/sections/${general.id}`, { token: s.teacher })).status, 400, 'general section kept');
  });
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll authoring e2e steps passed');
process.exit(failures ? 1 : 0);
