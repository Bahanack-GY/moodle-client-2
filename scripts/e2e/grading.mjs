// End-to-end check of teacher grading (regression item from the previous prototype):
// student submits online -> teacher's desktop syncs -> grades OFFLINE -> grade reaches Moodle
// -> student sees it. Also: students are refused, web grading works, out-of-range grades rejected.
// Prereqs: stack up + moodle:setup + central on :5000 (AUTH_RATE_LIMIT_PER_MIN=100).
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const desktopDist = path.join(root, 'apps/desktop/dist');
const { startLocalBackend } = await import(pathToFileURL(path.join(desktopDist, 'local-backend.js')).href);
const { memorySecretBox } = await import(pathToFileURL(path.join(desktopDist, 'crypto/secret-box.js')).href);

const CENTRAL = process.env.E2E_CENTRAL ?? 'http://localhost:5000';
const API = `${CENTRAL}/api/v1`;
const LOCAL = 'http://127.0.0.1:5193/api/v1';
const RUN = Math.random().toString(36).slice(2, 7);
const STUDENT = { username: `etu.grad${RUN}`, password: 'Etu_Grad_2026!' };
const TEACHER = { username: 'prof.ngono', password: 'Prof_Dev_2026!' };

const proxy = { down: false };
const proxyServer = http.createServer((req, res) => {
  if (proxy.down) return req.socket.destroy();
  const up = http.request(`${CENTRAL}${req.url}`, { method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => req.socket.destroy());
  req.pipe(up);
});
await new Promise((r) => proxyServer.listen(5192, '127.0.0.1', r));
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-grading-e2e-'));
const app = await startLocalBackend({
  port: 5193, rendererOrigin: 'http://localhost:5173', dataDir, centralUrl: 'http://127.0.0.1:5192/api/v1',
  secretBox: memorySecretBox(), deviceName: 'e2e-teacher', sync: { onlineIntervalMs: 1500, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
});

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
async function until(what, fn, ms = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`timed out waiting for: ${what}`);
}

console.log('Grading e2e (teacher, offline)');
const s = {};
try {
  await step('setup: fresh student in GL submits TP1 online', async () => {
    const admin = (await central('POST', '/auth/login', { body: { username: 'admin', password: 'Moodle_Dev_2026!' } })).body;
    const token = execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
      "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
    await central('PUT', '/admin/config/server-token', { token: admin.accessToken, body: { token } });
    const gl = (await central('GET', '/admin/courses', { token: admin.accessToken })).body.find((c) => c.shortname === 'GL');
    const created = await central('POST', '/admin/moodle-users', { token: admin.accessToken,
      body: { ...STUDENT, firstname: 'Nadia', lastname: `Ekane ${RUN}`, email: `etu.grad${RUN}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: [gl.moodleId] } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    s.studentMoodleId = created.body.user.moodleUserId;
    const st = (await central('POST', '/auth/login', { body: STUDENT })).body;
    s.student = st.accessToken;
    await central('POST', '/courses/refresh', { token: s.student });
    const tp1 = (await central('GET', '/assignments', { token: s.student })).body.find((a) => a.courseTitle === 'Génie Logiciel');
    const sub = await central('PUT', `/assignments/${tp1.id}/submission`, { token: s.student, body: { submissionText: `<p>Copie de ${RUN}</p>`, state: 'SUBMITTED' } });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    s.studentAssignmentId = tp1.id;
  });

  await step('students are refused at the grading routes (403)', async () => {
    assert.equal((await central('GET', '/grading/queue', { token: s.student })).status, 403);
  });

  await step("teacher's desktop syncs and sees the submission in the grading queue", async () => {
    const add = await local('POST', '/profiles', { body: TEACHER });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    s.teacher = (await local('POST', '/auth/login', { body: { profileId: add.body.id, password: TEACHER.password } })).body.accessToken;
    const item = await until('submission in queue', async () => {
      const q = await local('GET', '/grading/queue', { token: s.teacher });
      return q.body?.find?.((i) => i.studentMoodleUserId === s.studentMoodleId && i.courseTitle === 'Génie Logiciel');
    });
    assert.equal(item.state, 'SUBMITTED');
    assert.match(item.submissionText, new RegExp(`Copie de ${RUN}`));
    s.item = item;
  });

  await step('the teacher grades OFFLINE: saved locally, shown "en attente"', async () => {
    proxy.down = true;
    await until('offline', async () => (await local('GET', '/sync/status', { token: s.teacher })).body.phase === 'offline');
    const tooHigh = await local('PUT', `/grading/${s.item.submissionId}`, { token: s.teacher, body: { grade: 999 } });
    assert.equal(tooHigh.status, 409, 'grade above the maximum must be refused');
    const r = await local('PUT', `/grading/${s.item.submissionId}`, { token: s.teacher, body: { grade: 15.5, feedback: 'Bonne analyse des heuristiques — à compléter.' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.sync, 'pending');
    assert.equal(r.body.state, 'GRADED');
  });

  await step('network returns -> the grade reaches Moodle -> the student sees it', async () => {
    proxy.down = false;
    await until('grade pushed', async () => {
      const st = (await local('GET', '/sync/status', { token: s.teacher })).body;
      return st.phase === 'synced' && st.pendingCount === 0;
    });
    const graded = await until('student sees the grade', async () => {
      await central('POST', '/courses/refresh', { token: s.student });
      const a = (await central('GET', `/assignments/${s.studentAssignmentId}`, { token: s.student })).body;
      return a.submission?.grade === 15.5 ? a : null;
    });
    assert.equal(graded.submission.state, 'GRADED');
  });

  await step('grading from the web (central) works too', async () => {
    const t = (await central('POST', '/auth/login', { body: TEACHER })).body.accessToken;
    const q = (await central('GET', '/grading/queue', { token: t })).body;
    const item = q.find((i) => i.studentMoodleUserId === s.studentMoodleId);
    const r = await central('PUT', `/grading/${item.submissionId}`, { token: t, body: { grade: 17, feedback: 'Révisé après relecture.' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.grade, 17);
  });
} finally {
  await app.close();
  proxyServer.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll grading e2e steps passed');
process.exit(failures ? 1 : 0);
