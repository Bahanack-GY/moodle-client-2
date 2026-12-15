// End-to-end check of the Superadmin courses console: create a course, assign
// its teacher, enrol / remove a student, and the teacher sees the course.
// Prereqs: stack up + moodle:setup + central on :5000 (AUTH_RATE_LIMIT_PER_MIN=100) with the server token set.
// Run: node scripts/e2e/admin-courses.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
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

console.log(`Admin courses & enrolments e2e against ${API}`);
const s = {};

await step('a student cannot create courses or search people (403)', async () => {
  const st = await login('etu.mbarga', 'Etu_Dev_2026!');
  s.student = st;
  assert.equal((await call('POST', '/admin/courses', { token: st.accessToken, body: { fullname: 'x', shortname: 'x', categoryId: 1 } })).status, 403);
  assert.equal((await call('GET', '/admin/moodle-users?q=ngono', { token: st.accessToken })).status, 403);
});

await step('superadmin: categories and people search (whole Moodle site)', async () => {
  s.admin = (await login('admin', process.env.MOODLE_ADMIN_PASSWORD ?? 'Moodle_Dev_2026!')).accessToken;
  const cats = await call('GET', '/admin/course-categories', { token: s.admin });
  assert.equal(cats.status, 200, JSON.stringify(cats.body));
  assert.ok(cats.body.length >= 1);
  s.categoryId = cats.body[0].id;
  const people = await call('GET', '/admin/moodle-users?q=ngono', { token: s.admin });
  assert.equal(people.status, 200, JSON.stringify(people.body));
  s.teacher = people.body.find((p) => p.username === 'prof.ngono');
  assert.ok(s.teacher, `prof.ngono not found: ${JSON.stringify(people.body)}`);
  const students = await call('GET', '/admin/moodle-users?q=mbarga', { token: s.admin });
  s.studentPerson = students.body.find((p) => p.username === 'etu.mbarga');
  assert.ok(s.studentPerson);
  assert.deepEqual((await call('GET', '/admin/moodle-users?q=a', { token: s.admin })).body, [], 'one letter is not a search');
});

await step('superadmin creates a course with its teacher in one step', async () => {
  const r = await call('POST', '/admin/courses', {
    token: s.admin,
    body: { fullname: `Cours test admin ${RUN}`, shortname: `ADM-${RUN}`, categoryId: s.categoryId, teacherMoodleUserIds: [s.teacher.moodleUserId] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.warning, null);
  assert.deepEqual(r.body.course.teachers, [s.teacher.name]);
  s.courseId = r.body.course.moodleId;
});

await step('the same short name twice is refused (409)', async () => {
  const r = await call('POST', '/admin/courses', { token: s.admin, body: { fullname: 'Doublon', shortname: `ADM-${RUN}`, categoryId: s.categoryId } });
  assert.equal(r.status, 409, JSON.stringify(r.body));
});

await step('enrol a student; members list teachers first', async () => {
  const r = await call('POST', `/admin/courses/${s.courseId}/members`, { token: s.admin, body: { moodleUserIds: [s.studentPerson.moodleUserId], role: 'STUDENT' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.map((m) => [m.moodleUserId, m.role]), [[s.teacher.moodleUserId, 'TEACHER'], [s.studentPerson.moodleUserId, 'STUDENT']]);
  const list = await call('GET', '/admin/courses', { token: s.admin });
  const c = list.body.find((x) => x.moodleId === s.courseId);
  assert.deepEqual(c.teachers, [s.teacher.name]);
  assert.equal(c.studentCount, 1);
});

await step('the assigned teacher and the student see the new course within seconds', async () => {
  // Enrolling marks their mirror stale (ADR-008): the next request refreshes it in
  // the background, so the course appears on a following request.
  const t = await login('prof.ngono', 'Prof_Dev_2026!');
  const sees = async (token) => (await call('GET', '/courses', { token })).body.some((c) => c.title === `Cours test admin ${RUN}`);
  const within = async (token, who) => {
    for (let i = 0; i < 30; i++) {
      if (await sees(token)) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`${who} does not see the course after 30 s`);
  };
  await within(t.accessToken, 'teacher');
  await within(s.student.accessToken, 'student');
});

await step('remove the student from the course', async () => {
  const r = await call('DELETE', `/admin/courses/${s.courseId}/members/${s.studentPerson.moodleUserId}`, { token: s.admin });
  assert.equal(r.status, 204, JSON.stringify(r.body));
  const m = await call('GET', `/admin/courses/${s.courseId}/members`, { token: s.admin });
  assert.deepEqual(m.body.map((x) => x.role), ['TEACHER']);
});

await step('a plain ADMIN-level read cannot enrol (SUPERADMIN only) — student token refused', async () => {
  const r = await call('POST', `/admin/courses/${s.courseId}/members`, { token: s.student.accessToken, body: { moodleUserIds: [1], role: 'STUDENT' } });
  assert.equal(r.status, 403);
});

// ADR-012 (amended): a teacher creates their own course and is its teacher.
await step('a student cannot use the teacher course creation (403)', async () => {
  const r = await call('POST', '/teaching/courses', { token: s.student.accessToken, body: { fullname: 'x', shortname: 'x', categoryId: s.categoryId } });
  assert.equal(r.status, 403, JSON.stringify(r.body));
});

await step('a teacher creates their own course, is its only teacher, and sees it', async () => {
  const t = await login('prof.ngono', 'Prof_Dev_2026!');
  const cats = await call('GET', '/teaching/course-categories', { token: t.accessToken });
  assert.equal(cats.status, 200, JSON.stringify(cats.body));
  // teacherMoodleUserIds is not part of the teacher form; an extra field is rejected (whitelist).
  const sneaky = await call('POST', '/teaching/courses', {
    token: t.accessToken,
    body: { fullname: 'x', shortname: `ADM-${RUN}x`, categoryId: cats.body[0].id, teacherMoodleUserIds: [s.studentPerson.moodleUserId] },
  });
  assert.equal(sneaky.status, 400, `picking other teachers must be refused: ${JSON.stringify(sneaky.body)}`);
  const r = await call('POST', '/teaching/courses', {
    token: t.accessToken,
    body: { fullname: `Cours test enseignant ${RUN}`, shortname: `ADM-${RUN.slice(0, 4)}t`, categoryId: cats.body[0].id },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.warning, null);
  assert.deepEqual(r.body.course.teachers, [s.teacher.name]);
  const m = await call('GET', `/admin/courses/${r.body.course.moodleId}/members`, { token: s.admin });
  assert.deepEqual(m.body.map((x) => [x.moodleUserId, x.role]), [[s.teacher.moodleUserId, 'TEACHER']]);
  for (let i = 0; i < 30; i++) {
    if ((await call('GET', '/courses', { token: t.accessToken })).body.some((c) => c.title === `Cours test enseignant ${RUN}`)) return;
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error('the teacher does not see their new course after 30 s');
});

// Cleanup: delete the test courses this script creates (ADM-*), so the dev Moodle
// doesn't fill up. Not a step: a failure here doesn't fail the run.
try {
  const list = await call('GET', '/admin/courses', { token: s.admin });
  for (const c of (list.body ?? []).filter((x) => /^ADM-[a-z0-9]{5}$/.test(x.shortname))) {
    execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', 'admin/cli/delete_course.php', `--courseid=${c.moodleId}`, '--disablerecyclebin', '--non-interactive'], { stdio: 'ignore' });
  }
} catch (err) {
  console.log(`  (cleanup skipped: ${err.message.split('\n')[0]})`);
}

console.log(failures ? `\n${failures} step(s) failed` : '\nAll admin courses e2e steps passed');
process.exit(failures ? 1 : 0);
