// End-to-end check of self-registration (ADR-013):
//  - a student signs up, asks to join a course, the teacher accepts → the student
//    sees the course; another request is refused with a reason;
//  - a teacher applies with KYC documents → login says REGISTRATION_PENDING →
//    the SUPERADMIN views the documents and approves → the applicant logs in as
//    TEACHER; another application is refused → REGISTRATION_REJECTED + reason;
//  - permissions (student can't decide, ADMIN can't see KYC, documents need
//    SUPERADMIN) and the configuration switches.
// Prereqs: stack up + moodle:setup + central with the server token set, started with
// AUTH_RATE_LIMIT_PER_MIN=100 REGISTRATION_RATE_LIMIT_PER_HOUR=100 (the default 5/h
// per IP would stop a second run).
// Run: node scripts/e2e/registration.mjs   (E2E_API=http://localhost:5030/api/v1 for another central)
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
async function call(method, path, { token, body, form } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) return { status: res.status, type, bytes: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  return { status: res.status, type, body: text ? JSON.parse(text) : null };
}
const login = (username, password) => call('POST', '/auth/login', { body: { username, password } });
const show = (r) => JSON.stringify(r.body ?? r.status);

// Tiny generated documents (no fixtures in the repo).
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function application(who, { identity = true, credential = true, fakeIdentity = false } = {}) {
  const f = new FormData();
  const fields = {
    firstname: who.firstname, lastname: who.lastname, email: who.email, phone: '+237 6 99 00 00 00', username: who.username,
    password: who.password, institution: 'ENSPY — test e2e', subjects: 'Tests automatisés', message: `Run ${RUN}`,
  };
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  if (identity) {
    f.append('identity', fakeIdentity ? new Blob(['not a pdf'], { type: 'application/pdf' }) : new Blob([PNG], { type: 'image/png' }), fakeIdentity ? 'cni.pdf' : 'cni.png');
  }
  if (credential) f.append('credential', new Blob([PDF], { type: 'application/pdf' }), 'diplome.pdf');
  return f;
}

console.log(`Self-registration e2e against ${API} (run ${RUN})`);
const s = {};
const student1 = { firstname: 'Étudiant', lastname: `Un ${RUN}`, email: `etu.reg1.${RUN}@example.cm`, username: `etu.reg1.${RUN}`, password: 'Reg_Etu_2026!' };
const student2 = { firstname: 'Étudiante', lastname: `Deux ${RUN}`, email: `etu.reg2.${RUN}@example.cm`, username: `etu.reg2.${RUN}`, password: 'Reg_Etu_2026!' };
const teacher1 = { firstname: 'Enseignante', lastname: `Une ${RUN}`, email: `ens.reg1.${RUN}@example.cm`, username: `ens.reg1.${RUN}`, password: 'Reg_Ens_2026!' };
const teacher2 = { firstname: 'Enseignant', lastname: `Deux ${RUN}`, email: `ens.reg2.${RUN}@example.cm`, username: `ens.reg2.${RUN}`, password: 'Reg_Ens_2026!' };

await step('public config advertises both forms', async () => {
  s.admin = (await login('admin', ADMIN_PASSWORD)).body.accessToken;
  assert.ok(s.admin, 'admin login failed');
  // Make sure both switches are on (a previous failed run may have left one off).
  await call('PATCH', '/admin/config', { token: s.admin, body: { studentSignupOpen: true, teacherApplicationsOpen: true } });
  const r = await call('GET', '/config/public');
  assert.deepEqual(r.body.registration, { students: true, teachers: true }, show(r));
});

await step('student sign-up: validation, then the account is created and signed in', async () => {
  const weak = await call('POST', '/registration/students', { body: { ...student1, password: 'faible' } });
  assert.equal(weak.status, 400, show(weak));
  const r = await call('POST', '/registration/students', { body: student1 });
  assert.equal(r.status, 201, show(r));
  assert.equal(r.body.user.role, 'STUDENT');
  assert.equal(r.body.user.username, student1.username);
  s.st1 = r.body.accessToken;
  const again = await call('POST', '/registration/students', { body: { ...student1, email: `autre.${RUN}@example.cm` } });
  assert.equal(again.status, 409, show(again));
  assert.deepEqual(again.body.details, ['username']);
  const taken = await call('POST', '/registration/students', { body: { ...student2, email: student1.email } });
  assert.equal(taken.status, 409, show(taken));
  assert.deepEqual(taken.body.details, ['email']);
  const r2 = await call('POST', '/registration/students', { body: student2 });
  assert.equal(r2.status, 201, show(r2));
  s.st2 = r2.body.accessToken;
  // The new account logs in normally.
  assert.equal((await login(student1.username, student1.password)).status, 200);
});

await step('setup: a course taught by prof.ngono', async () => {
  const cats = await call('GET', '/admin/course-categories', { token: s.admin });
  const people = await call('GET', '/admin/moodle-users?q=ngono', { token: s.admin });
  s.ngono = people.body.find((p) => p.username === 'prof.ngono');
  assert.ok(s.ngono, show(people));
  const r = await call('POST', '/admin/courses', {
    token: s.admin,
    body: { fullname: `Cours inscription ${RUN}`, shortname: `REG-${RUN}`, categoryId: cats.body[0].id, teacherMoodleUserIds: [s.ngono.moodleUserId] },
  });
  assert.equal(r.status, 201, show(r));
  s.courseId = r.body.course.moodleId;
  s.teacher = (await login('prof.ngono', 'Prof_Dev_2026!')).body.accessToken;
});

await step('catalogue lists the course; students ask to join (one pending request each)', async () => {
  // The catalogue is cached up to 60 s on central: poll.
  let found;
  for (let i = 0; i < 70 && !found; i++) {
    const cat = await call('GET', '/catalogue/courses', { token: s.st1 });
    assert.equal(cat.status, 200, show(cat));
    found = cat.body.find((c) => c.moodleId === s.courseId);
    if (!found) await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(found, 'course not in the catalogue');
  assert.ok(found.teachers.includes(s.ngono.name));
  const r = await call('POST', '/enrolment-requests', { token: s.st1, body: { moodleCourseId: s.courseId, message: 'Je souhaite suivre ce cours.' } });
  assert.equal(r.status, 201, show(r));
  assert.equal(r.body.status, 'PENDING');
  s.req1 = r.body.id;
  const dup = await call('POST', '/enrolment-requests', { token: s.st1, body: { moodleCourseId: s.courseId } });
  assert.equal(dup.status, 409, show(dup));
  const r2 = await call('POST', '/enrolment-requests', { token: s.st2, body: { moodleCourseId: s.courseId } });
  assert.equal(r2.status, 201, show(r2));
  s.req2 = r2.body.id;
});

await step('a student cannot review or decide requests (403)', async () => {
  assert.equal((await call('GET', '/enrolment-requests/review', { token: s.st1 })).status, 403);
  assert.equal((await call('POST', `/enrolment-requests/${s.req2}/approve`, { token: s.st1 })).status, 403);
});

await step('the teacher sees both requests, accepts one and refuses the other with a reason', async () => {
  const q = await call('GET', `/enrolment-requests/review?moodleCourseId=${s.courseId}`, { token: s.teacher });
  assert.equal(q.status, 200, show(q));
  assert.deepEqual(q.body.map((x) => x.requester.username).sort(), [student1.username, student2.username].sort());
  const a = await call('POST', `/enrolment-requests/${s.req1}/approve`, { token: s.teacher });
  assert.equal(a.status, 200, show(a));
  assert.equal(a.body.status, 'APPROVED');
  const rj = await call('POST', `/enrolment-requests/${s.req2}/reject`, { token: s.teacher, body: { reason: 'Cours complet' } });
  assert.equal(rj.status, 200, show(rj));
  assert.equal(rj.body.status, 'REJECTED');
  const again = await call('POST', `/enrolment-requests/${s.req1}/approve`, { token: s.teacher });
  assert.equal(again.status, 409, show(again));
});

await step('the accepted student sees the course; the refused one sees the reason', async () => {
  let sees = false;
  for (let i = 0; i < 30 && !sees; i++) {
    sees = (await call('GET', '/courses', { token: s.st1 })).body.some((c) => c.serverId === s.courseId);
    if (!sees) await new Promise((r) => setTimeout(r, 1000));
  }
  assert.ok(sees, 'student 1 does not see the course after 30 s');
  const mine = await call('GET', '/enrolment-requests', { token: s.st2 });
  const r = mine.body.find((x) => x.id === s.req2);
  assert.equal(r.status, 'REJECTED');
  assert.equal(r.reason, 'Cours complet');
  assert.equal(r.decidedBy, s.ngono.name);
});

await step('teacher application: documents are checked (type by content, both required)', async () => {
  const missing = await call('POST', '/registration/teachers', { form: application(teacher1, { credential: false }) });
  assert.equal(missing.status, 400, show(missing));
  assert.ok(missing.body.details.some((d) => d.startsWith('credential')), show(missing));
  const fake = await call('POST', '/registration/teachers', { form: application(teacher1, { fakeIdentity: true }) });
  assert.equal(fake.status, 400, show(fake));
  assert.ok(fake.body.details.some((d) => d.startsWith('identity')), show(fake));
  const r = await call('POST', '/registration/teachers', { form: application(teacher1) });
  assert.equal(r.status, 201, show(r));
  assert.equal(r.body.username, teacher1.username);
  s.app1 = r.body.id;
  const dup = await call('POST', '/registration/teachers', { form: application({ ...teacher1, email: `x.${RUN}@example.cm` }) });
  assert.equal(dup.status, 409, show(dup));
  const r2 = await call('POST', '/registration/teachers', { form: application(teacher2) });
  assert.equal(r2.status, 201, show(r2));
  s.app2 = r2.body.id;
});

await step('the applicant cannot log in yet: REGISTRATION_PENDING (wrong password stays 401)', async () => {
  const r = await login(teacher1.username, teacher1.password);
  assert.equal(r.status, 403, show(r));
  assert.equal(r.body.code, 'REGISTRATION_PENDING');
  const wrong = await login(teacher1.username, 'Wrong_Pass_2026!');
  assert.equal(wrong.status, 401, show(wrong));
});

await step('KYC is SUPERADMIN-only: student, ADMIN and anonymous are refused', async () => {
  assert.equal((await call('GET', '/admin/teacher-applications?status=PENDING', { token: s.st1 })).status, 403);
  assert.equal((await call('GET', '/admin/teacher-applications?status=PENDING')).status, 401);
  // Promote student 2 to ADMIN for the check, then put the role back.
  const users = await call('GET', '/admin/users', { token: s.admin });
  s.st2Central = users.body.find((u) => u.username === student2.username);
  assert.ok(s.st2Central, 'student 2 not in /admin/users');
  const p = await call('PATCH', `/admin/users/${s.st2Central.id}/role`, { token: s.admin, body: { role: 'ADMIN' } });
  assert.equal(p.status, 200, show(p));
  try {
    assert.equal((await call('GET', '/admin/teacher-applications?status=PENDING', { token: s.st2 })).status, 403);
    const ov = await call('GET', '/admin/overview', { token: s.st2 });
    assert.equal(ov.status, 200, show(ov));
    assert.equal(ov.body.pendingTeacherApplications, null);
  } finally {
    await call('PATCH', `/admin/users/${s.st2Central.id}/role`, { token: s.admin, body: { role: null } });
  }
});

await step('superadmin lists the application and opens both documents', async () => {
  const list = await call('GET', '/admin/teacher-applications?status=PENDING', { token: s.admin });
  assert.equal(list.status, 200, show(list));
  assert.ok(list.body.some((a) => a.id === s.app1));
  const ov = await call('GET', '/admin/overview', { token: s.admin });
  assert.ok(ov.body.pendingTeacherApplications >= 2, show(ov));
  const d = await call('GET', `/admin/teacher-applications/${s.app1}`, { token: s.admin });
  assert.equal(d.status, 200, show(d));
  assert.equal(d.body.status, 'PENDING');
  assert.deepEqual(d.body.documents.map((x) => x.kind).sort(), ['credential', 'identity']);
  assert.ok(!('password' in d.body) && !('passwordEnc' in d.body), 'no password in the DTO');
  s.docs = d.body.documents;
  for (const doc of s.docs) {
    const f = await call('GET', `/admin/teacher-applications/${s.app1}/documents/${doc.id}`, { token: s.admin });
    assert.equal(f.status, 200);
    assert.equal(f.type.split(';')[0], doc.mimeType);
    assert.ok(f.bytes.equals(doc.kind === 'identity' ? PNG : PDF), `${doc.kind} bytes differ`);
    assert.equal((await call('GET', `/admin/teacher-applications/${s.app1}/documents/${doc.id}`, { token: s.st1 })).status, 403);
    assert.equal((await call('GET', `/admin/teacher-applications/${s.app1}/documents/${doc.id}`)).status, 401);
  }
});

await step('approve (with a course): documents deleted, the applicant logs in as TEACHER and teaches the course', async () => {
  const r = await call('POST', `/admin/teacher-applications/${s.app1}/approve`, { token: s.admin, body: { courseMoodleIds: [s.courseId] } });
  assert.equal(r.status, 200, show(r));
  assert.equal(r.body.status, 'APPROVED');
  assert.ok(!r.body.warning, show(r));
  assert.deepEqual(r.body.documents, []);
  assert.ok(r.body.documentsDeletedAt);
  assert.ok(r.body.moodleUserId > 0);
  assert.equal((await call('GET', `/admin/teacher-applications/${s.app1}/documents/${s.docs[0].id}`, { token: s.admin })).status, 404);
  const l = await login(teacher1.username, teacher1.password);
  assert.equal(l.status, 200, show(l));
  assert.equal(l.body.user.role, 'TEACHER');
  let sees = false;
  for (let i = 0; i < 30 && !sees; i++) {
    sees = (await call('GET', '/courses', { token: l.body.accessToken })).body.some((c) => c.serverId === s.courseId);
    if (!sees) await new Promise((res) => setTimeout(res, 1000));
  }
  assert.ok(sees, 'the new teacher does not see the assigned course after 30 s');
  const again = await call('POST', `/admin/teacher-applications/${s.app1}/approve`, { token: s.admin, body: {} });
  assert.equal(again.status, 409, show(again));
});

await step('reject needs a reason; the applicant then sees REGISTRATION_REJECTED with it', async () => {
  const empty = await call('POST', `/admin/teacher-applications/${s.app2}/reject`, { token: s.admin, body: { reason: '' } });
  assert.equal(empty.status, 400, show(empty));
  const r = await call('POST', `/admin/teacher-applications/${s.app2}/reject`, { token: s.admin, body: { reason: 'Diplôme illisible' } });
  assert.equal(r.status, 200, show(r));
  assert.equal(r.body.status, 'REJECTED');
  assert.deepEqual(r.body.documents, []);
  const l = await login(teacher2.username, teacher2.password);
  assert.equal(l.status, 403, show(l));
  assert.equal(l.body.code, 'REGISTRATION_REJECTED');
  assert.deepEqual(l.body.details, ['Diplôme illisible']);
});

await step('configuration switches close the forms (403 REGISTRATION_CLOSED)', async () => {
  try {
    const p = await call('PATCH', '/admin/config', { token: s.admin, body: { studentSignupOpen: false, teacherApplicationsOpen: false } });
    assert.equal(p.status, 200, show(p));
    assert.deepEqual((await call('GET', '/config/public')).body.registration, { students: false, teachers: false });
    const st = await call('POST', '/registration/students', { body: { ...student1, username: `etu.closed.${RUN}`, email: `closed.${RUN}@example.cm` } });
    assert.equal(st.status, 403, show(st));
    assert.equal(st.body.code, 'REGISTRATION_CLOSED');
    const te = await call('POST', '/registration/teachers', { form: application({ ...teacher2, username: `ens.closed.${RUN}`, email: `closed2.${RUN}@example.cm` }) });
    assert.equal(te.status, 403, show(te));
    assert.equal(te.body.code, 'REGISTRATION_CLOSED');
    // Only a SUPERADMIN can flip them.
    assert.equal((await call('PATCH', '/admin/config', { token: s.st1, body: { studentSignupOpen: true } })).status, 403);
  } finally {
    await call('PATCH', '/admin/config', { token: s.admin, body: { studentSignupOpen: true, teacherApplicationsOpen: true } });
  }
});

// Cleanup (not a step): delete the test course and the Moodle accounts this run created.
try {
  if (s.courseId) {
    execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', 'admin/cli/delete_course.php', `--courseid=${s.courseId}`, '--disablerecyclebin', '--non-interactive'], { stdio: 'ignore' });
  }
  const names = [student1, student2, teacher1].map((u) => u.username);
  const php = `define('CLI_SCRIPT', true); require 'config.php'; require_once $CFG->dirroot . '/user/lib.php';
foreach (${JSON.stringify(names).replace(/"/g, "'")} as $u) { $x = $DB->get_record('user', ['username' => $u, 'deleted' => 0]); if ($x) { delete_user($x); } }`;
  execFileSync('docker', ['compose', 'exec', '-T', 'moodle', 'php', '-r', php], { stdio: 'ignore' });
} catch (err) {
  console.log(`  (cleanup skipped: ${err.message.split('\n')[0]})`);
}

console.log(failures ? `\n${failures} step(s) failed` : '\nAll self-registration e2e steps passed');
process.exit(failures ? 1 : 0);
