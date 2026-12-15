// End-to-end check of the Demandes page API and enrolment periods (ADR-014):
//  - the period is open by default; a teacher closes it / schedules it / ends it
//    → POST /enrolment-requests is refused with 403 ENROLMENT_CLOSED (details = status);
//    reopened → accepted; closing after opening is enforced;
//  - a teacher can't read or change the period of a course they don't teach;
//    the SUPERADMIN sees and changes every course;
//  - requests already sent stay reviewable after the period closes;
//  - cross-course review list, bulk approve / reject with per-item results,
//    history with who decided and the reason.
// Prereqs: stack up + moodle:setup + central with the server token set, started with
// AUTH_RATE_LIMIT_PER_MIN=100 REGISTRATION_RATE_LIMIT_PER_HOUR=100.
// Run: node scripts/e2e/enrolment-windows.mjs   (E2E_API=http://localhost:5030/api/v1 for another central)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
const ADMIN_PASSWORD = process.env.MOODLE_ADMIN_PASSWORD ?? 'Moodle_Dev_2026!';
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
const login = (username, password) => call('POST', '/auth/login', { body: { username, password } });
const show = (r) => JSON.stringify(r.body ?? r.status);
const inDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString();

console.log(`Enrolment periods + Demandes e2e against ${API} (run ${RUN})`);
const s = {};
const students = [1, 2].map((i) => ({
  firstname: 'Étudiant', lastname: `Période ${i} ${RUN}`, email: `etu.win${i}.${RUN}@example.cm`, username: `etu.win${i}.${RUN}`, password: 'Win_Etu_2026!',
}));

await step('setup: two students, a course taught by prof.ngono and one he does not teach', async () => {
  s.admin = (await login('admin', ADMIN_PASSWORD)).body?.accessToken;
  assert.ok(s.admin, 'admin login failed');
  s.teacher = (await login('prof.ngono', 'Prof_Dev_2026!')).body?.accessToken;
  assert.ok(s.teacher, 'teacher login failed');
  await call('PATCH', '/admin/config', { token: s.admin, body: { studentSignupOpen: true } });
  s.st = [];
  for (const st of students) {
    const r = await call('POST', '/registration/students', { body: st });
    assert.equal(r.status, 201, show(r));
    s.st.push(r.body.accessToken);
  }
  const cats = await call('GET', '/admin/course-categories', { token: s.admin });
  const people = await call('GET', '/admin/moodle-users?q=ngono', { token: s.admin });
  s.ngono = people.body.find((p) => p.username === 'prof.ngono');
  assert.ok(s.ngono, show(people));
  const a = await call('POST', '/admin/courses', {
    token: s.admin,
    body: { fullname: `Cours période A ${RUN}`, shortname: `WIN-A-${RUN}`, categoryId: cats.body[0].id, teacherMoodleUserIds: [s.ngono.moodleUserId] },
  });
  assert.equal(a.status, 201, show(a));
  s.courseA = a.body.course.moodleId;
  const b = await call('POST', '/admin/courses', {
    token: s.admin,
    body: { fullname: `Cours période B ${RUN}`, shortname: `WIN-B-${RUN}`, categoryId: cats.body[0].id, teacherMoodleUserIds: [] },
  });
  assert.equal(b.status, 201, show(b));
  s.courseB = b.body.course.moodleId;
});

await step('both courses reach the catalogue, open by default (no period set)', async () => {
  // The course list is cached up to 60 s on central: poll.
  let a;
  let b;
  for (let i = 0; i < 70 && !(a && b); i++) {
    const cat = await call('GET', '/catalogue/courses', { token: s.st[0] });
    assert.equal(cat.status, 200, show(cat));
    a = cat.body.find((c) => c.moodleId === s.courseA);
    b = cat.body.find((c) => c.moodleId === s.courseB);
    if (!(a && b)) await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(a && b, 'courses not in the catalogue');
  assert.deepEqual(a.window, { status: 'OPEN', accepting: true, opensAt: null, closesAt: null });
  const w = await call('GET', `/enrolment-windows/${s.courseA}`, { token: s.teacher });
  assert.equal(w.status, 200, show(w));
  assert.equal(w.body.open, true);
  assert.equal(w.body.updatedBy, null);
});

await step('a teacher only manages the courses he teaches (403 on the other one)', async () => {
  const list = await call('GET', '/enrolment-windows', { token: s.teacher });
  assert.equal(list.status, 200, show(list));
  assert.ok(list.body.some((c) => c.moodleCourseId === s.courseA), 'course A missing for the teacher');
  assert.ok(!list.body.some((c) => c.moodleCourseId === s.courseB), 'course B listed for the teacher');
  const put = await call('PUT', `/enrolment-windows/${s.courseB}`, { token: s.teacher, body: { open: false, opensAt: null, closesAt: null } });
  assert.equal(put.status, 403, show(put));
  assert.equal((await call('GET', `/enrolment-windows/${s.courseB}`, { token: s.teacher })).status, 403);
  // Students never manage periods.
  assert.equal((await call('GET', '/enrolment-windows', { token: s.st[0] })).status, 403);
  assert.equal((await call('PUT', `/enrolment-windows/${s.courseA}`, { token: s.st[0], body: { open: false } })).status, 403);
});

await step('the SUPERADMIN sees every course and can change any period', async () => {
  const list = await call('GET', '/enrolment-windows', { token: s.admin });
  assert.equal(list.status, 200, show(list));
  assert.ok(list.body.some((c) => c.moodleCourseId === s.courseA) && list.body.some((c) => c.moodleCourseId === s.courseB), 'admin does not see both');
  const put = await call('PUT', `/enrolment-windows/${s.courseB}`, { token: s.admin, body: { open: true, opensAt: null, closesAt: inDays(30) } });
  assert.equal(put.status, 200, show(put));
  assert.equal(put.body.status, 'OPEN');
  assert.equal(put.body.updatedBy !== null, true);
  assert.equal((await call('PUT', '/enrolment-windows/999999999', { token: s.admin, body: { open: true, opensAt: null, closesAt: null } })).status, 404);
});

await step('closed, scheduled or ended → POST refused with 403 ENROLMENT_CLOSED; closing must follow opening', async () => {
  const cases = [
    [{ open: false, opensAt: null, closesAt: null }, 'CLOSED'],
    [{ open: true, opensAt: inDays(3), closesAt: inDays(10) }, 'SCHEDULED'],
    [{ open: true, opensAt: inDays(-10), closesAt: inDays(-1) }, 'ENDED'],
  ];
  for (const [body, status] of cases) {
    const put = await call('PUT', `/enrolment-windows/${s.courseA}`, { token: s.teacher, body });
    assert.equal(put.status, 200, show(put));
    assert.equal(put.body.status, status);
    assert.equal(put.body.accepting, false);
    const r = await call('POST', '/enrolment-requests', { token: s.st[0], body: { moodleCourseId: s.courseA } });
    assert.equal(r.status, 403, show(r));
    assert.equal(r.body.code, 'ENROLMENT_CLOSED');
    assert.deepEqual(r.body.details, [status]);
  }
  const cat = await call('GET', '/catalogue/courses', { token: s.st[0] });
  assert.equal(cat.body.find((c) => c.moodleId === s.courseA).window.status, 'ENDED');
  const bad = await call('PUT', `/enrolment-windows/${s.courseA}`, { token: s.teacher, body: { open: true, opensAt: inDays(5), closesAt: inDays(1) } });
  assert.equal(bad.status, 400, show(bad));
  assert.equal(bad.body.code, 'VALIDATION_FAILED');
});

await step('open again → requests accepted; closing afterwards keeps them reviewable', async () => {
  const put = await call('PUT', `/enrolment-windows/${s.courseA}`, { token: s.teacher, body: { open: true, opensAt: inDays(-1), closesAt: inDays(7) } });
  assert.equal(put.status, 200, show(put));
  assert.equal(put.body.status, 'OPEN');
  const r1 = await call('POST', '/enrolment-requests', { token: s.st[0], body: { moodleCourseId: s.courseA, message: 'Période e2e' } });
  assert.equal(r1.status, 201, show(r1));
  const r2 = await call('POST', '/enrolment-requests', { token: s.st[1], body: { moodleCourseId: s.courseA } });
  assert.equal(r2.status, 201, show(r2));
  const r3 = await call('POST', '/enrolment-requests', { token: s.st[0], body: { moodleCourseId: s.courseB } });
  assert.equal(r3.status, 201, show(r3));
  [s.req1, s.req2, s.reqB] = [r1.body.id, r2.body.id, r3.body.id];
  const close = await call('PUT', `/enrolment-windows/${s.courseA}`, { token: s.teacher, body: { open: false, opensAt: null, closesAt: null } });
  assert.equal(close.status, 200, show(close));
  const q = await call('GET', `/enrolment-requests/review?moodleCourseId=${s.courseA}`, { token: s.teacher });
  assert.deepEqual(q.body.map((x) => x.id).sort(), [s.req1, s.req2].sort());
  const list = await call('GET', '/enrolment-windows', { token: s.teacher });
  assert.equal(list.body.find((c) => c.moodleCourseId === s.courseA).pending, 2);
});

await step('cross-course review: the teacher sees only his courses, the SUPERADMIN sees all', async () => {
  const t = await call('GET', '/enrolment-requests/review', { token: s.teacher });
  assert.equal(t.status, 200, show(t));
  const tIds = t.body.map((x) => x.id);
  assert.ok(tIds.includes(s.req1) && tIds.includes(s.req2), 'teacher misses his requests');
  assert.ok(!tIds.includes(s.reqB), 'teacher sees a course he does not teach');
  const a = await call('GET', '/enrolment-requests/review', { token: s.admin });
  assert.ok([s.req1, s.req2, s.reqB].every((id) => a.body.some((x) => x.id === id)), 'admin misses some requests');
});

await step('bulk approve: per-item results (his two OK, the other course FORBIDDEN), then 409 on a second run', async () => {
  const r = await call('POST', '/enrolment-requests/bulk', { token: s.teacher, body: { action: 'APPROVE', ids: [s.req1, s.req2, s.reqB] } });
  assert.equal(r.status, 200, show(r));
  assert.equal(r.body.succeeded, 2, show(r));
  assert.equal(r.body.failed, 1);
  const byId = Object.fromEntries(r.body.results.map((x) => [x.id, x]));
  assert.equal(byId[s.req1].request.status, 'APPROVED');
  assert.equal(byId[s.req2].ok, true);
  assert.equal(byId[s.reqB].code, 'FORBIDDEN');
  const again = await call('POST', '/enrolment-requests/bulk', { token: s.teacher, body: { action: 'APPROVE', ids: [s.req1] } });
  assert.equal(again.body.results[0].code, 'CONFLICT', show(again));
  const bad = await call('POST', '/enrolment-requests/bulk', { token: s.teacher, body: { action: 'MAYBE', ids: [] } });
  assert.equal(bad.status, 400, show(bad));
  assert.equal((await call('POST', '/enrolment-requests/bulk', { token: s.st[0], body: { action: 'APPROVE', ids: [s.reqB] } })).status, 403);
});

await step('bulk reject by the SUPERADMIN with a reason; history shows who decided and why', async () => {
  const r = await call('POST', '/enrolment-requests/bulk', { token: s.admin, body: { action: 'REJECT', ids: [s.reqB], reason: 'Groupe complet' } });
  assert.equal(r.status, 200, show(r));
  assert.equal(r.body.succeeded, 1, show(r));
  const th = await call('GET', '/enrolment-requests/review?status=DECIDED', { token: s.teacher });
  assert.equal(th.status, 200, show(th));
  const h1 = th.body.find((x) => x.id === s.req1);
  assert.equal(h1?.status, 'APPROVED');
  assert.equal(h1.decidedBy, s.ngono.name);
  assert.ok(!th.body.some((x) => x.id === s.reqB), 'teacher history shows another course');
  const ah = await call('GET', `/enrolment-requests/review?status=DECIDED&moodleCourseId=${s.courseB}`, { token: s.admin });
  const hb = ah.body.find((x) => x.id === s.reqB);
  assert.equal(hb?.status, 'REJECTED');
  assert.equal(hb.reason, 'Groupe complet');
  const mine = await call('GET', '/enrolment-requests', { token: s.st[0] });
  assert.equal(mine.body.find((x) => x.id === s.reqB).reason, 'Groupe complet');
});

await step('the accepted students see course A', async () => {
  let sees = false;
  for (let i = 0; i < 30 && !sees; i++) {
    sees = (await call('GET', '/courses', { token: s.st[1] })).body.some((c) => c.serverId === s.courseA);
    if (!sees) await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(sees, 'student 2 does not see course A after 30 s');
});

// Cleanup (not a step): delete the test courses and the Moodle accounts this run created.
// The two CourseEnrolmentWindow rows stay (keyed by Moodle course ids that are never reused).
try {
  for (const id of [s.courseA, s.courseB].filter(Boolean)) {
    execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', 'admin/cli/delete_course.php', `--courseid=${id}`, '--disablerecyclebin', '--non-interactive'], { stdio: 'ignore' });
  }
  const names = students.map((u) => u.username);
  const php = `define('CLI_SCRIPT', true); require 'config.php'; require_once $CFG->dirroot . '/user/lib.php';
foreach (${JSON.stringify(names).replace(/"/g, "'")} as $u) { $x = $DB->get_record('user', ['username' => $u, 'deleted' => 0]); if ($x) { delete_user($x); } }`;
  execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', '-r', php], { stdio: 'ignore' });
} catch (err) {
  console.log(`  (cleanup skipped: ${err.message.split('\n')[0]})`);
}

console.log(failures ? `\n${failures} step(s) failed` : '\nAll enrolment-period e2e steps passed');
process.exit(failures ? 1 : 0);
