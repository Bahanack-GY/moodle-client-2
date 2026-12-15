// End-to-end check of assignment authoring (ADR-015) against the real Moodle,
// through central and the local_mcauthoring plugin (save_assign / get_assign):
//  - the teacher creates an assignment in IHM, reads it back and edits it;
//    invalid drafts and students are refused
//  - the student (web) sees it and submits online text
//  - the teacher sees the submission to grade ("À corriger")
//  - a student's desktop gets the assignment through sync
//  - the teacher deletes it; it disappears everywhere
// Prereqs: stack up + moodle:setup (installs the plugin) + central (E2E_CENTRAL, default :5000).
// Everything it creates is named "ZZ E2E Devoir ..." and deleted at the end.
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
const STUDENT = { username: 'etu.mbarga', password: 'Etu_Dev_2026!' };
const NAME = `ZZ E2E Devoir ${RUN}`;

let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); } catch (err) { failures++; console.log(`  ✖ ${name}\n      ${String(err?.stack ?? err).split('\n').slice(0, 4).join('\n      ')}`); }
}
async function call(base, method, p, { token, body } = {}) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const central = (m, p, o) => call(API, m, p, o);
const ok = (r, status = 200) => assert.equal(r.status, status, JSON.stringify(r.body));
const allModules = (course) => course.sections.flatMap((s) => s.modules);
async function until(what, fn, ms = 40_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 300)); }
  throw new Error(`timed out waiting for: ${what}`);
}

const day = 86_400_000;
const at = (days, h = 23, m = 59) => { const d = new Date(Date.now() + days * day); d.setHours(h, m, 0, 0); return d.toISOString(); };
const draft = (extra = {}) => ({
  name: NAME,
  intro: 'Rédigez une courte analyse.\n\nUne page au maximum.',
  allowSubmissionsFromDate: new Date(Date.now() - 3_600_000).toISOString(),
  dueDate: at(7),
  cutoffDate: null,
  gradingDueDate: null,
  maxGrade: 20,
  onlineText: true,
  fileSubmissions: false,
  maxFiles: 1,
  maxFileBytes: 0,
  visible: true,
  ...extra,
});

console.log('Assignment authoring e2e');
const s = {};
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-assign-e2e-'));
let app;
try {
  await step('setup: teacher and student log in; IHM and a section to write in', async () => {
    s.teacher = (await central('POST', '/auth/login', { body: TEACHER })).body.accessToken;
    s.student = (await central('POST', '/auth/login', { body: STUDENT })).body.accessToken;
    assert.ok(s.teacher && s.student, 'both logged in');
    s.ihm = (await central('GET', '/courses', { token: s.teacher })).body.find((c) => c.shortName === 'IHM');
    assert.ok(s.ihm, 'teacher has IHM');
    const course = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    assert.equal(course.canEdit, true);
    s.section = course.sections.find((x) => x.sectionIndex === 1) ?? course.sections[0];
  });

  await step('invalid drafts are refused with their reasons (400 VALIDATION_FAILED)', async () => {
    const post = (body) => central('POST', `/authoring/courses/${s.ihm.id}/assignments`, { token: s.teacher, body: { ...body, sectionId: s.section.id } });
    const none = await post(draft({ onlineText: false, fileSubmissions: false }));
    assert.equal(none.status, 400);
    assert.deepEqual(none.body.details, ['submissionTypes']);
    const dates = await post(draft({ allowSubmissionsFromDate: at(10), dueDate: at(3) }));
    assert.equal(dates.status, 400);
    assert.ok(dates.body.details.includes('dates'), JSON.stringify(dates.body));
    const grade = await post(draft({ name: '', maxGrade: 0 }));
    assert.deepEqual(grade.body.details, ['name', 'maxGrade']);
  });

  await step('teacher creates the assignment; it is in the course and in the assignments list at once', async () => {
    const r = await central('POST', `/authoring/courses/${s.ihm.id}/assignments`, { token: s.teacher, body: { ...draft(), sectionId: s.section.id } });
    ok(r, 201);
    s.cmid = r.body.moodleId;
    const course = (await central('GET', `/courses/${s.ihm.id}`, { token: s.teacher })).body;
    s.module = allModules(course).find((m) => m.modType === 'assign' && m.serverId === s.cmid);
    assert.ok(s.module, 'assign module mirrored');
    assert.equal(s.module.name, NAME);
    const a = (await central('GET', '/assignments', { token: s.teacher })).body.find((x) => x.name === NAME);
    assert.ok(a, 'in the teacher’s assignments list');
    assert.equal(a.moduleId, s.module.id, 'the list links the assignment to its module (edit link)');
    assert.equal(a.requiresText, true);
    assert.equal(a.requiresFile, false);
    assert.equal(a.maxGrade, 20);
    s.assignmentId = a.id;
  });

  await step('teacher reads it back for the editor and edits it', async () => {
    const ed = await central('GET', `/authoring/assignments/${s.module.id}`, { token: s.teacher });
    ok(ed);
    assert.equal(ed.body.name, NAME);
    assert.equal(ed.body.intro, 'Rédigez une courte analyse.\n\nUne page au maximum.');
    assert.equal(ed.body.assignmentId, s.assignmentId);
    assert.equal(ed.body.hasSubmissions, false);
    assert.equal(ed.body.dueDate, new Date(Math.floor(Date.parse(draft().dueDate) / 1000) * 1000).toISOString());
    const { moduleId: _m, assignmentId: _a, hasSubmissions: _h, ...current } = ed.body;
    const edited = { ...current, name: `${NAME} v2`, maxGrade: 15, dueDate: at(9), cutoffDate: at(12), gradingDueDate: at(14), fileSubmissions: true, maxFiles: 2, maxFileBytes: 5 * 1024 * 1024 };
    ok(await central('PUT', `/authoring/assignments/${s.module.id}`, { token: s.teacher, body: edited }));
    const ed2 = (await central('GET', `/authoring/assignments/${s.module.id}`, { token: s.teacher })).body;
    assert.equal(ed2.name, `${NAME} v2`);
    assert.equal(ed2.maxGrade, 15);
    assert.deepEqual([ed2.onlineText, ed2.fileSubmissions, ed2.maxFiles, ed2.maxFileBytes], [true, true, 2, 5 * 1024 * 1024]);
    assert.ok(ed2.cutoffDate && ed2.gradingDueDate, 'optional dates saved');
    const a = (await central('GET', `/assignments/${s.assignmentId}`, { token: s.teacher })).body;
    assert.equal(a.name, `${NAME} v2`);
    assert.equal(a.maxGrade, 15);
    assert.equal(a.requiresFile, true);
    assert.equal(a.maxFiles, 2);
    const bad = await central('PUT', `/authoring/assignments/${s.module.id}`, { token: s.teacher, body: { ...edited, cutoffDate: at(8) } });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.details.includes('cutoffDate'), JSON.stringify(bad.body));
  });

  await step('a student is refused the authoring routes', async () => {
    assert.equal((await central('POST', `/authoring/courses/${s.ihm.id}/assignments`, { token: s.student, body: { ...draft(), sectionId: s.section.id } })).status, 403);
    assert.equal((await central('GET', `/authoring/assignments/${s.module.id}`, { token: s.student })).status, 403);
    assert.equal((await central('PUT', `/authoring/assignments/${s.module.id}`, { token: s.student, body: draft() })).status, 403);
  });

  await step('the student sees the assignment (web) and submits online text', async () => {
    s.studentAssignment = await until('assignment visible to the student', async () => {
      const list = (await central('GET', '/assignments', { token: s.student })).body;
      return list.find?.((x) => x.name === `${NAME} v2`) ?? null;
    });
    assert.equal(s.studentAssignment.maxGrade, 15);
    assert.equal(s.studentAssignment.requiresText, true);
    const sub = await central('PUT', `/assignments/${s.studentAssignment.id}/submission`, {
      token: s.student, body: { submissionText: `<p>Analyse ${RUN}</p>`, state: 'SUBMITTED' },
    });
    ok(sub);
    assert.equal(sub.body.state, 'SUBMITTED');
  });

  await step('the teacher sees it to grade ("À corriger"), and the editor says students have submitted', async () => {
    const item = await until('submission in the grading queue', async () => {
      await central('POST', '/courses/refresh', { token: s.teacher });
      const q = (await central('GET', `/grading/queue?assignmentId=${s.assignmentId}`, { token: s.teacher })).body;
      return q.find?.((i) => i.state === 'SUBMITTED' && (i.submissionText ?? '').includes(`Analyse ${RUN}`)) ?? null;
    });
    assert.equal(item.maxGrade, 15);
    assert.ok((await central('GET', '/assignments', { token: s.teacher })).body.some((x) => x.id === s.assignmentId), 'in the teacher’s list');
    assert.equal((await central('GET', `/authoring/assignments/${s.module.id}`, { token: s.teacher })).body.hasSubmissions, true);
  });

  await step("desktop: the student's device gets the assignment through sync", async () => {
    app = await startLocalBackend({
      port: 5191, rendererOrigin: 'http://localhost:5173', dataDir, centralUrl: API,
      secretBox: memorySecretBox(), deviceName: 'e2e-assignments', sync: { onlineIntervalMs: 60_000, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
    });
    const LOCAL = 'http://127.0.0.1:5191/api/v1';
    const local = (m, p, o) => call(LOCAL, m, p, o);
    const p = await local('POST', '/profiles', { body: STUDENT });
    ok(p, 201);
    const tok = (await local('POST', '/auth/login', { body: { profileId: p.body.id, password: STUDENT.password } })).body.accessToken;
    const a = await until('assignment synced to the desktop', async () => {
      const list = (await local('GET', '/assignments', { token: tok })).body;
      return list?.find?.((x) => x.name === `${NAME} v2`) ?? null;
    });
    assert.equal(a.maxGrade, 15);
    assert.equal(a.submission?.state, 'SUBMITTED', 'the web submission came along');
  });
} finally {
  await step('cleanup: the teacher deletes the assignment; it is gone for everyone', async () => {
    if (!s.module) return;
    ok(await central('DELETE', `/authoring/modules/${s.module.id}`, { token: s.teacher }));
    assert.ok(!(await central('GET', '/assignments', { token: s.teacher })).body.some((x) => x.name.startsWith(NAME)), 'gone from the teacher’s list');
    assert.equal((await central('GET', `/authoring/assignments/${s.module.id}`, { token: s.teacher })).status, 404);
    await until('gone for the student', async () => !(await central('GET', '/assignments', { token: s.student })).body.some((x) => x.name.startsWith(NAME)));
  });
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll assignment e2e steps passed');
process.exit(failures ? 1 : 0);
