// End-to-end check of offline quizzes (ADR-006) against the real Moodle:
//  A) prepare online -> answer + finish OFFLINE -> sync -> graded by Moodle
//  B) S12: the attempt is changed in Moodle directly meanwhile -> sequencecheck conflict
//     -> student informed, answers reset -> re-answer -> graded
// Prereqs: stack up + moodle:setup (seeds the quiz) + central on :5000.
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { startLocalBackend } = await import(pathToFileURL(path.join(root, 'apps/desktop/dist/local-backend.js')).href);
const { memorySecretBox } = await import(pathToFileURL(path.join(root, 'apps/desktop/dist/crypto/secret-box.js')).href);

const CENTRAL = process.env.E2E_CENTRAL ?? 'http://localhost:5000';
const API = `${CENTRAL}/api/v1`;
const MOODLE = 'http://localhost:8080';
const RUN = Math.random().toString(36).slice(2, 7);

const proxy = { down: false };
const proxyServer = http.createServer((req, res) => {
  if (proxy.down) return req.socket.destroy();
  const up = http.request(`${CENTRAL}${req.url}`, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on('error', () => req.socket.destroy());
  req.pipe(up);
});
await new Promise((r) => proxyServer.listen(5196, '127.0.0.1', r));
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-quiz-e2e-'));
const app = await startLocalBackend({
  port: 5197, rendererOrigin: 'http://localhost:5173', dataDir, centralUrl: 'http://127.0.0.1:5196/api/v1',
  secretBox: memorySecretBox(), deviceName: 'e2e-quiz', sync: { onlineIntervalMs: 1500, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
});
const LOCAL = 'http://127.0.0.1:5197/api/v1';

let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); } catch (err) { failures++; console.log(`  ✖ ${name}\n      ${String(err?.message ?? err).split('\n').join('\n      ')}`); }
}
async function call(base, method, p, { token, body } = {}) {
  const res = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const central = (m, p, o) => call(API, m, p, o);
const local = (m, p, o) => call(LOCAL, m, p, o);
async function until(what, fn, ms = 40_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`timed out waiting for: ${what}`);
}
/** Correct answers, read from Moodle's own HTML: true/false -> "1" (true); multichoice -> option "0". */
function correctAnswers(attempt) {
  return attempt.pages.map((p) => {
    const name = p.html.match(/name="(q\d+:\d+_answer)"/)?.[1];
    assert.ok(name, `no answer field in slot ${p.slot}`);
    return { name, value: p.type === 'truefalse' ? '1' : '0' };
  });
}

async function newStudent(adminToken, ihmId, label) {
  const cred = { username: `etu.quiz${label}${RUN}`, password: 'Etu_Quiz_2026!' };
  const r = await central('POST', '/admin/moodle-users', { token: adminToken,
    body: { ...cred, firstname: 'Quiz', lastname: `${label} ${RUN}`, email: `etu.quiz${label}${RUN}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: [ihmId] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return cred;
}

console.log('Offline quizzes e2e');
const s = {};
try {
  await step('setup: two fresh students in IHM', async () => {
    const admin = (await central('POST', '/auth/login', { body: { username: 'admin', password: 'Moodle_Dev_2026!' } })).body;
    const token = execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
      "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
    await central('PUT', '/admin/config/server-token', { token: admin.accessToken, body: { token } });
    const ihm = (await central('GET', '/admin/courses', { token: admin.accessToken })).body.find((c) => c.shortname === 'IHM');
    s.a = await newStudent(admin.accessToken, ihm.moodleId, 'a');
    s.b = await newStudent(admin.accessToken, ihm.moodleId, 'b');
  });

  await step('A: the offline-capable quiz syncs to the desktop', async () => {
    const p = await local('POST', '/profiles', { body: s.a });
    s.tokA = (await local('POST', '/auth/login', { body: { profileId: p.body.id, password: s.a.password } })).body.accessToken;
    const quiz = await until('quiz synced', async () => (await local('GET', '/quizzes', { token: s.tokA })).body?.find?.((q) => q.name.startsWith('Quiz')));
    assert.equal(quiz.allowOffline, true);
    assert.equal(quiz.maxGrade, 10);
    s.quizA = quiz;
  });

  await step('A: preparing the attempt (online once) downloads both questions', async () => {
    const r = await local('POST', `/quizzes/${s.quizA.id}/attempts`, { token: s.tokA });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.pages.length, 2);
    assert.ok(r.body.pages.every((p) => !('sequencecheck' in p)), 'sequencecheck must not reach the client');
    s.attA = r.body;
  });

  await step('A: OFFLINE, the student answers and finishes; it waits "en attente"', async () => {
    proxy.down = true;
    await until('offline', async () => (await local('GET', '/sync/status', { token: s.tokA })).body.phase === 'offline');
    const r = await local('PUT', `/quiz-attempts/${s.attA.id}`, { token: s.tokA, body: { answers: correctAnswers(s.attA), finish: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.sync, 'pending');
    assert.equal(r.body.finishRequested, true);
    const bad = await local('PUT', `/quiz-attempts/${s.attA.id}`, { token: s.tokA, body: { answers: [{ name: 'sesskey', value: 'x' }], finish: false } });
    assert.equal(bad.status, 400, 'non-question fields must be refused');
  });

  await step('A: network returns -> submitted to Moodle and graded 10/10', async () => {
    proxy.down = false;
    const q = await until('graded', async () => {
      const x = (await local('GET', `/quizzes/${s.quizA.id}`, { token: s.tokA })).body;
      return x.attempt?.state === 'finished' && x.attempt.grade !== null ? x : null;
    });
    assert.equal(q.attempt.grade, 10);
    assert.equal(q.attempt.sync, 'synced');
  });

  await step('B (S12): the attempt changes in Moodle while the student answers offline -> conflict, student informed', async () => {
    await local('DELETE', `/profiles/${(await local('GET', '/profiles')).body[0].id}`, { token: s.tokA });
    const p = await local('POST', '/profiles', { body: s.b });
    s.tokB = (await local('POST', '/auth/login', { body: { profileId: p.body.id, password: s.b.password } })).body.accessToken;
    const quiz = await until('quiz synced', async () => (await local('GET', '/quizzes', { token: s.tokB })).body?.find?.((q) => q.name.startsWith('Quiz')));
    s.quizB = quiz;
    s.attB = (await local('POST', `/quizzes/${quiz.id}/attempts`, { token: s.tokB })).body;

    proxy.down = true;
    await until('offline', async () => (await local('GET', '/sync/status', { token: s.tokB })).body.phase === 'offline');
    await local('PUT', `/quiz-attempts/${s.attB.id}`, { token: s.tokB, body: { answers: correctAnswers(s.attB), finish: true } });

    // Meanwhile the same attempt is answered directly in Moodle (as from Moodle's own website).
    const tok = (await (await fetch(`${MOODLE}/login/token.php`, { method: 'POST', body: new URLSearchParams({ ...s.b, service: 'moodle_mobile_app' }) })).json()).token;
    const ws = async (fn, params) => {
      // Only the attempt functions take the offline-attempts preflight; others reject unknown params.
      const preflight = /mod_quiz_(get_attempt_data|process_attempt)/.test(fn)
        ? { 'preflightdata[0][name]': 'confirmdatasaved', 'preflightdata[0][value]': '1' } : {};
      return (await fetch(`${MOODLE}/webservice/rest/server.php`, { method: 'POST',
        body: new URLSearchParams({ wstoken: tok, wsfunction: fn, moodlewsrestformat: 'json', ...preflight, ...params }) })).json();
    };
    const site = await ws('core_webservice_get_site_info', {});
    const courses = await ws('core_enrol_get_users_courses', { userid: site.userid });
    const mq = (await ws('mod_quiz_get_quizzes_by_courses', { 'courseids[0]': courses.find((c) => c.shortname === 'IHM').id })).quizzes.find((x) => x.name.startsWith('Quiz'));
    const open = (await ws('mod_quiz_get_user_attempts', { quizid: mq.id, status: 'unfinished' })).attempts[0];
    const page0 = await ws('mod_quiz_get_attempt_data', { attemptid: open.id, page: 0 });
    const q0 = page0.questions[0];
    const name = q0.html.match(/name="(q\d+:\d+_answer)"/)[1];
    const r = await ws('mod_quiz_process_attempt', { attemptid: open.id, 'data[0][name]': `q${open.uniqueid}:${q0.slot}_:sequencecheck`, 'data[0][value]': String(q0.sequencecheck), 'data[1][name]': name, 'data[1][value]': '0' });
    assert.equal(r.state, 'inprogress', JSON.stringify(r));

    proxy.down = false;
    await until('conflict reported', async () => (await local('GET', '/sync/status', { token: s.tokB })).body.conflicts?.some((c) => /modifié ailleurs/.test(c.message)));
    const q = (await local('GET', `/quizzes/${s.quizB.id}`, { token: s.tokB })).body;
    assert.equal(q.attempt.state, 'inprogress', 'must not have been finished with stale answers');
    assert.deepEqual(q.attempt.answers, [], 'answers reset for the student to redo');
    s.attB = q.attempt;
  });

  await step('B: after the conflict, re-answering online finishes and grades the attempt', async () => {
    const r = await local('PUT', `/quiz-attempts/${s.attB.id}`, { token: s.tokB, body: { answers: correctAnswers(s.attB), finish: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const q = await until('graded', async () => {
      const x = (await local('GET', `/quizzes/${s.quizB.id}`, { token: s.tokB })).body;
      return x.attempt?.state === 'finished' && x.attempt.grade !== null ? x : null;
    });
    assert.equal(q.attempt.grade, 10);
  });
} finally {
  await app.close();
  proxyServer.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll quiz e2e steps passed');
process.exit(failures ? 1 : 0);
