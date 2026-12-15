// End-to-end check of file submissions (regression item from the previous prototype):
// files attached OFFLINE on the desktop reach Moodle with the submission; limits enforced;
// web (central) attachments work too. Prereqs: stack up + moodle:setup + central on :5000.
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
const LOCAL = 'http://127.0.0.1:5195/api/v1';
const RUN = Math.random().toString(36).slice(2, 7);
const STUDENT = { username: `etu.files${RUN}`, password: 'Etu_Files_2026!' };

const proxy = { down: false };
const proxyServer = http.createServer((req, res) => {
  if (proxy.down) return req.socket.destroy();
  const up = http.request(`${CENTRAL}${req.url}`, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on('error', () => req.socket.destroy());
  req.pipe(up);
});
await new Promise((r) => proxyServer.listen(5194, '127.0.0.1', r));
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-files-e2e-'));
const app = await startLocalBackend({
  port: 5195, rendererOrigin: 'http://localhost:5173', dataDir, centralUrl: 'http://127.0.0.1:5194/api/v1',
  secretBox: memorySecretBox(), deviceName: 'e2e-files', sync: { onlineIntervalMs: 1500, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
});

let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); } catch (err) { failures++; console.log(`  ✖ ${name}\n      ${String(err?.message ?? err).split('\n').join('\n      ')}`); }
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
const local = (m, p, o) => call(LOCAL, m, p, o);
const fileForm = (name, content, type = 'application/pdf') => { const f = new FormData(); f.set('file', new Blob([content], { type }), name); return f; };
async function until(what, fn, ms = 40_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`timed out waiting for: ${what}`);
}

console.log('File submissions e2e');
const s = {};
try {
  await step('setup: fresh student in GL with a desktop profile, first sync done', async () => {
    const admin = (await central('POST', '/auth/login', { body: { username: 'admin', password: 'Moodle_Dev_2026!' } })).body;
    const token = execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
      "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
    await central('PUT', '/admin/config/server-token', { token: admin.accessToken, body: { token } });
    const gl = (await central('GET', '/admin/courses', { token: admin.accessToken })).body.find((c) => c.shortname === 'GL');
    const ihm = (await central('GET', '/admin/courses', { token: admin.accessToken })).body.find((c) => c.shortname === 'IHM');
    const c = await central('POST', '/admin/moodle-users', { token: admin.accessToken,
      body: { ...STUDENT, firstname: 'Paul', lastname: `Atangana ${RUN}`, email: `etu.files${RUN}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: [gl.moodleId, ihm.moodleId] } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const p = await local('POST', '/profiles', { body: STUDENT });
    s.token = (await local('POST', '/auth/login', { body: { profileId: p.body.id, password: STUDENT.password } })).body.accessToken;
    await until('first sync', async () => (await local('GET', '/sync/status', { token: s.token })).body.phase === 'synced');
    const list = (await local('GET', '/assignments', { token: s.token })).body;
    s.gl = list.find((a) => a.courseTitle === 'Génie Logiciel');
    s.ihm = list.find((a) => a.courseTitle === 'Interaction Homme-Machine');
    assert.equal(s.gl.maxFiles, 3);
  });

  await step('OFFLINE: two files attached to a draft are kept on the device ("en attente")', async () => {
    proxy.down = true;
    await until('offline', async () => (await local('GET', '/sync/status', { token: s.token })).body.phase === 'offline');
    const a = await local('POST', `/assignments/${s.gl.id}/submission/files`, { token: s.token, form: fileForm('Rapport-étude.pdf', '%PDF-1.4 rapport') });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const b = await local('POST', `/assignments/${s.gl.id}/submission/files`, { token: s.token, form: fileForm('annexe.txt', 'annexe', 'text/plain') });
    assert.equal(b.body.files.length, 2);
    assert.ok(b.body.files.every((f) => f.pending));
    const saved = await local('PUT', `/assignments/${s.gl.id}/submission`, { token: s.token, body: { submissionText: '<p>Voir fichiers joints</p>', state: 'DRAFT' } });
    assert.equal(saved.body.sync, 'pending');
    assert.equal(saved.body.files.map((f) => f.filename).sort().join(','), 'Rapport-étude.pdf,annexe.txt');
  });

  await step('the assignment limit is enforced (max 3 files)', async () => {
    await local('POST', `/assignments/${s.gl.id}/submission/files`, { token: s.token, form: fileForm('trois.txt', '3', 'text/plain') });
    const fourth = await local('POST', `/assignments/${s.gl.id}/submission/files`, { token: s.token, form: fileForm('quatre.txt', '4', 'text/plain') });
    assert.equal(fourth.status, 409);
    const sub = (await local('GET', `/assignments/${s.gl.id}`, { token: s.token })).body.submission;
    const third = sub.files.find((f) => f.filename === 'trois.txt');
    const del = await local('DELETE', `/assignments/${s.gl.id}/submission/files/${third.id}`, { token: s.token });
    assert.equal(del.status, 200);
    assert.equal(del.body.files.length, 2);
  });

  await step('network returns -> the files reach Moodle with the submission, names intact', async () => {
    proxy.down = false;
    await until('synced', async () => { const x = (await local('GET', '/sync/status', { token: s.token })).body; return x.phase === 'synced' && x.pendingCount === 0; });
    const st = (await central('POST', '/auth/login', { body: STUDENT })).body.accessToken;
    s.central = st;
    const a = await until('Moodle holds the files', async () => {
      await central('POST', '/courses/refresh', { token: st });
      const x = (await central('GET', `/assignments/${s.gl.id}`, { token: st })).body;
      return x.submission?.files?.length === 2 ? x : null;
    });
    assert.equal(a.submission.files.map((f) => f.filename).sort().join(','), 'Rapport-étude.pdf,annexe.txt');
    assert.match(a.submission.submissionText, /Voir fichiers joints/);
  });

  await step('web: a file attached in the browser reaches Moodle when the submission is saved', async () => {
    const up = await central('POST', `/assignments/${s.ihm.id}/submission/files`, { token: s.central, form: fileForm('maquette.png', 'PNGDATA', 'image/png') });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.files[0].pending, true);
    const saved = await central('PUT', `/assignments/${s.ihm.id}/submission`, { token: s.central, body: { submissionText: '<p>Maquette jointe</p>', state: 'DRAFT' } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await central('POST', '/courses/refresh', { token: s.central });
    const a = (await central('GET', `/assignments/${s.ihm.id}`, { token: s.central })).body;
    assert.deepEqual(a.submission.files.map((f) => f.filename), ['maquette.png']);
  });
} finally {
  await app.close();
  proxyServer.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll file submission e2e steps passed');
process.exit(failures ? 1 : 0);
