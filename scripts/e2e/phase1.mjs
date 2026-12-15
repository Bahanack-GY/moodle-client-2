// End-to-end check of the central server against the dev Moodle.
// Prereqs: `pnpm stack:up`, `pnpm moodle:setup`, central server running (`pnpm server:dev`).
// Run:     node scripts/e2e/phase1.mjs
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
const ADMIN_PW = process.env.MOODLE_ADMIN_PASSWORD ?? 'Moodle_Dev_2026!';

let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (err) {
    failures++;
    console.log(`  ✖ ${name}\n      ${String(err?.message ?? err).split('\n').join('\n      ')}`);
  }
}

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const login = (username, password) => call('POST', '/auth/login', { body: { username, password } });

/** Revoke a user's Moodle tokens directly in Moodle's DB (simulates expiry, S11). */
function revokeMoodleTokens(username) {
  execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-c',
    `DELETE FROM mdl_external_tokens WHERE userid = (SELECT id FROM mdl_user WHERE username = '${username}');`],
    { stdio: 'pipe' });
}

console.log(`Phase 1 e2e against ${API}`);
const s = {};

await step('wrong password -> 401 INVALID_CREDENTIALS', async () => {
  const r = await login('etu.mbarga', 'not-the-password');
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'INVALID_CREDENTIALS');
});

await step('student logs in; role detected as STUDENT', async () => {
  const r = await login('etu.mbarga', 'Etu_Dev_2026!');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.role, 'STUDENT');
  assert.ok(r.body.accessToken);
  s.student = r.body;
});

await step('teacher logs in; role detected as TEACHER', async () => {
  const r = await login('prof.ngono', 'Prof_Dev_2026!');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.role, 'TEACHER');
  s.teacher = r.body;
});

await step('admin (in SUPERADMIN_USERNAMES) logs in as SUPERADMIN', async () => {
  const r = await login('admin', ADMIN_PW);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.role, 'SUPERADMIN');
});

await step('stored Moodle token is encrypted at rest (no plaintext token in Postgres)', async () => {
  const out = execFileSync('docker', ['compose', 'exec', '-T', 'central-db', 'psql', '-U', 'mc', '-d', 'moodle_client_central',
    '-At', '-c', `SELECT "moodleTokenEnc" FROM "User" WHERE username = 'etu.mbarga';`]).toString().trim();
  assert.match(out, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
});

await step('GET /auth/me returns the user', async () => {
  const r = await call('GET', '/auth/me', { token: s.student.accessToken });
  assert.equal(r.status, 200);
  assert.equal(r.body.username, 'etu.mbarga');
});

await step('POST /courses/refresh imports IHM and GL with contents', async () => {
  const r = await call('POST', '/courses/refresh', { token: s.student.accessToken });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.courses >= 2, `courses=${r.body.courses}`);
  assert.ok(r.body.modules >= 8, `modules=${r.body.modules}`);
  assert.ok(r.body.files >= 2, `files=${r.body.files}`);
});

await step('GET /courses lists them; GET /courses/:id returns sections + modules', async () => {
  const list = await call('GET', '/courses', { token: s.student.accessToken });
  assert.equal(list.status, 200);
  const ihm = list.body.find((c) => c.shortName === 'IHM');
  assert.ok(ihm, 'IHM course missing');
  s.ihmId = ihm.id;
  const detail = await call('GET', `/courses/${ihm.id}`, { token: s.student.accessToken });
  assert.equal(detail.status, 200);
  const mods = detail.body.sections.flatMap((x) => x.modules);
  assert.ok(mods.some((m) => m.modType === 'url' && m.externalUrl?.startsWith('https://')), 'url module missing');
  assert.ok(mods.some((m) => m.modType === 'assign'), 'assign module missing');
  assert.ok(mods.some((m) => m.modType === 'resource' && m.files.length > 0), 'resource file missing');
});

await step("a user cannot read another user's course (404, no leak)", async () => {
  const r = await call('GET', `/courses/${s.ihmId}`, { token: s.teacher.accessToken });
  assert.equal(r.status, 404);
});

await step('S11: Moodle revokes the token -> 401 MOODLE_REAUTH_REQUIRED, user flagged', async () => {
  revokeMoodleTokens('etu.mbarga');
  const r = await call('POST', '/courses/refresh', { token: s.student.accessToken });
  assert.equal(r.status, 401, JSON.stringify(r.body));
  assert.equal(r.body.code, 'MOODLE_REAUTH_REQUIRED');
  const me = await call('GET', '/auth/me', { token: s.student.accessToken });
  assert.equal(me.body.moodleTokenExpired, true);
});

await step('S11: local data is kept while disconnected from Moodle', async () => {
  const r = await call('GET', '/courses', { token: s.student.accessToken });
  assert.equal(r.status, 200);
  assert.ok(r.body.length >= 2);
});

await step('S11: reconnect with the password restores Moodle access', async () => {
  const r = await call('POST', '/auth/moodle/reconnect', { token: s.student.accessToken, body: { password: 'Etu_Dev_2026!' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.moodleTokenExpired, false);
  const again = await call('POST', '/courses/refresh', { token: s.student.accessToken });
  assert.equal(again.status, 200, JSON.stringify(again.body));
});

await step('validation errors use the common error shape', async () => {
  const r = await call('POST', '/auth/login', { body: { username: 'x' } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'VALIDATION_FAILED');
  assert.ok(Array.isArray(r.body.details));
});

console.log(failures ? `\n${failures} step(s) failed` : '\nAll Phase 1 e2e steps passed');
process.exit(failures ? 1 : 0);
