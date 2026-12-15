// End-to-end check of the Superadmin console (M2, scenario S8) and the server token (M6).
// Prereqs: stack up + moodle:setup + central on :5000 (AUTH_RATE_LIMIT_PER_MIN=100). Run: node scripts/e2e/phase4.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
const MOODLE = 'http://localhost:8080';
const RUN = Math.random().toString(36).slice(2, 7);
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
const login = async (username, password) => (await call('POST', '/auth/login', { body: { username, password } })).body;

/** The dev server token created by infra/moodle/dev-setup.php. */
function devServerToken() {
  return execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
    "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
}

console.log(`Phase 4 (Superadmin, S8) e2e against ${API}`);
const s = {};

await step('S8: a student is refused on every admin screen (403 FORBIDDEN)', async () => {
  const st = await login('etu.mbarga', 'Etu_Dev_2026!');
  for (const p of ['/admin/overview', '/admin/users', '/admin/courses', '/admin/config']) {
    const r = await call('GET', p, { token: st.accessToken });
    assert.equal(r.status, 403, `${p} -> ${r.status}`);
    assert.equal(r.body.code, 'FORBIDDEN');
  }
  const create = await call('POST', '/admin/moodle-users', { token: st.accessToken, body: {} });
  assert.equal(create.status, 403, 'role check must happen before validation');
});

await step('a teacher is refused too', async () => {
  const t = await login('prof.ngono', 'Prof_Dev_2026!');
  assert.equal((await call('GET', '/admin/users', { token: t.accessToken })).status, 403);
});

await step('the Superadmin sees the overview; Moodle actions need the server token first', async () => {
  const a = await login('admin', 'Moodle_Dev_2026!');
  assert.equal(a.user.role, 'SUPERADMIN');
  s.admin = a.accessToken;
  s.adminId = a.user.id;
  const o = await call('GET', '/admin/overview', { token: s.admin });
  assert.equal(o.status, 200);
  assert.ok(o.body.usersByRole.STUDENT >= 1);
});

await step('M6: a student\'s token is refused as server token (not a site admin)', async () => {
  const res = await fetch(`${MOODLE}/login/token.php`, { method: 'POST', body: new URLSearchParams({ username: 'etu.mbarga', password: 'Etu_Dev_2026!', service: 'moodle_mobile_app' }) });
  const { token } = await res.json();
  const r = await call('PUT', '/admin/config/server-token', { token: s.admin, body: { token } });
  assert.equal(r.status, 400, JSON.stringify(r.body));
});

await step('M6: the server token is verified (site admin) and stored encrypted', async () => {
  const r = await call('PUT', '/admin/config/server-token', { token: s.admin, body: { token: devServerToken() } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.serverTokenSet, true);
  assert.equal(r.body.serverTokenUsername, 'admin');
  const raw = execFileSync('docker', ['compose', 'exec', '-T', 'central-db', 'psql', '-U', 'mc', '-d', 'moodle_client_central', '-At', '-c',
    'SELECT "moodleAdminTokenEnc" FROM "ServerConfig";']).toString().trim();
  assert.match(raw, /^v1\./, 'token must be stored encrypted');
});

await step('S8: the Superadmin sees the list of all Moodle courses', async () => {
  const r = await call('GET', '/admin/courses', { token: s.admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ihm = r.body.find((c) => c.shortname === 'IHM');
  assert.ok(ihm && r.body.some((c) => c.shortname === 'GL'), JSON.stringify(r.body));
  s.ihmMoodleId = ihm.moodleId;
});

await step('S8: the Superadmin creates a teacher account in Moodle, enrolled in IHM', async () => {
  s.newUser = { username: `prof.e2e${RUN}`, password: 'Prof_E2e_2026!' };
  const r = await call('POST', '/admin/moodle-users', {
    token: s.admin,
    body: { ...s.newUser, firstname: 'Brigitte', lastname: 'Essomba', email: `prof.e2e${RUN}@ens.example`, role: 'TEACHER', enrolInMoodleCourseIds: [s.ihmMoodleId] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.user.role, 'TEACHER');
  assert.equal(r.body.warning, null, `enrolment should succeed: ${r.body.warning}`);
  s.newUserId = r.body.user.id;
});

await step('Moodle\'s enrolment email was delivered (Mailpit)', async () => {
  const res = await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:prof.e2e${RUN}@ens.example`)}`);
  const j = await res.json();
  assert.ok(j.messages_count >= 1, `no email for the new teacher: ${JSON.stringify(j).slice(0, 200)}`);
});

await step('the new teacher can log in with that role and sees the IHM course', async () => {
  const t = await login(s.newUser.username, s.newUser.password);
  assert.equal(t.user.role, 'TEACHER', JSON.stringify(t));
  await call('POST', '/courses/refresh', { token: t.accessToken });
  const courses = await call('GET', '/courses', { token: t.accessToken });
  assert.ok(courses.body.some((c) => c.shortName === 'IHM'));
});

await step('S8: the Superadmin changes the role (ADMIN) and can reset it to the detected one', async () => {
  const up = await call('PATCH', `/admin/users/${s.newUserId}/role`, { token: s.admin, body: { role: 'ADMIN' } });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.role, 'ADMIN');
  assert.equal(up.body.roleOverridden, true);
  const asAdmin = await login(s.newUser.username, s.newUser.password);
  assert.equal(asAdmin.user.role, 'ADMIN');
  s.plainAdmin = asAdmin.accessToken;
});

await step('an ADMIN supervises but cannot act (SUPERADMIN-only actions are 403)', async () => {
  assert.equal((await call('GET', '/admin/users', { token: s.plainAdmin })).status, 200);
  assert.equal((await call('PATCH', `/admin/users/${s.adminId}/role`, { token: s.plainAdmin, body: { role: 'STUDENT' } })).status, 403);
  assert.equal((await call('PATCH', '/admin/config', { token: s.plainAdmin, body: { announcement: 'x' } })).status, 403);
});

await step('the Superadmin cannot demote themselves', async () => {
  const r = await call('PATCH', `/admin/users/${s.adminId}/role`, { token: s.admin, body: { role: 'TEACHER' } });
  assert.equal(r.status, 403);
});

await step('resetting the override goes back to the role detected from Moodle (TEACHER)', async () => {
  const r = await call('PATCH', `/admin/users/${s.newUserId}/role`, { token: s.admin, body: { role: null } });
  assert.equal(r.body.roleOverridden, false);
  assert.equal(r.body.role, 'TEACHER', 'detected from the editingteacher enrolment at last login');
});

await step('announcement set by the Superadmin is visible publicly; all actions are audited', async () => {
  const msg = `Maintenance samedi ${RUN}`;
  assert.equal((await call('PATCH', '/admin/config', { token: s.admin, body: { announcement: msg } })).status, 200);
  const pub = await call('GET', '/config/public');
  assert.equal(pub.status, 200);
  assert.equal(pub.body.announcement, msg);
  const audit = await call('GET', '/admin/audit', { token: s.admin });
  const actions = audit.body.map((a) => a.action);
  for (const a of ['admin.server_token.set', 'admin.moodle_user.create', 'admin.role.set', 'admin.config.update']) {
    assert.ok(actions.includes(a), `missing audit entry ${a}`);
  }
  await call('PATCH', '/admin/config', { token: s.admin, body: { announcement: null } });
});

console.log(failures ? `\n${failures} step(s) failed` : '\nAll Phase 4 e2e steps passed');
process.exit(failures ? 1 : 0);
