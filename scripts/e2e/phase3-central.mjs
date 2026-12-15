// End-to-end check of the central sync hub (device sessions, pull, push) against the dev Moodle.
// Prereqs: stack up + moodle:setup + central server running. Run: node scripts/e2e/phase3-central.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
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
const count = (pull) => Object.fromEntries(Object.entries(pull.changes).map(([k, v]) => [k, v.length]));

console.log(`Phase 3 (central sync hub) e2e against ${API}`);
const s = {};

// Each run uses a FRESH student (created through the admin console API): the dev
// Moodle keeps state, and a submission finalised by an earlier run can't be edited again.
const RUN = Math.random().toString(36).slice(2, 7);
const STUDENT = { username: `etu.sync${RUN}`, password: 'Etu_Sync_2026!' };
await step('setup: a fresh student enrolled in IHM and GL', async () => {
  const { execFileSync } = await import('node:child_process');
  const admin = (await call('POST', '/auth/login', { body: { username: 'admin', password: process.env.MOODLE_ADMIN_PASSWORD ?? 'Moodle_Dev_2026!' } })).body;
  const token = execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
    "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
  await call('PUT', '/admin/config/server-token', { token: admin.accessToken, body: { token } });
  const courses = (await call('GET', '/admin/courses', { token: admin.accessToken })).body;
  const ids = courses.filter((c) => ['IHM', 'GL'].includes(c.shortname)).map((c) => c.moodleId);
  const r = await call('POST', '/admin/moodle-users', {
    token: admin.accessToken,
    body: { ...STUDENT, firstname: 'Étudiant', lastname: `Sync ${RUN}`, email: `etu.sync${RUN}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: ids },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.warning, null);
});

await step('device registration returns a one-time device token', async () => {
  const login = await call('POST', '/auth/login', { body: STUDENT });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const r = await call('POST', '/auth/devices', { token: login.body.accessToken, body: { name: 'PC-labo-e2e' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.deviceToken.length >= 40);
  s.deviceToken = r.body.deviceToken;
  s.deviceId = r.body.deviceId;
});

await step('device token exchanges for an access token (no password)', async () => {
  const r = await call('POST', '/auth/devices/token', { body: { deviceToken: s.deviceToken } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.username, STUDENT.username);
  s.token = r.body.accessToken;
});

await step('a forged device token is refused', async () => {
  const r = await call('POST', '/auth/devices/token', { body: { deviceToken: 'x'.repeat(43) } });
  assert.equal(r.status, 401);
});

await step('first pull returns the full dataset and liveIds', async () => {
  const r = await call('GET', '/sync/pull', { token: s.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.moodle, 'ok');
  const c = count(r.body);
  assert.ok(c.course >= 2 && c.module >= 8 && c.assignment >= 2, JSON.stringify(c));
  assert.ok(c.grade >= 1, `grades: ${JSON.stringify(c)}`);
  assert.equal(r.body.liveIds.course.length, c.course);
  s.cursor = new Date(Date.parse(r.body.serverTime) - 60_000).toISOString();
  s.assignment = r.body.changes.assignment.find((a) => a.data.name.startsWith('TP1'));
  assert.ok(s.assignment, 'TP1 assignment missing');
  console.log(`      counts: ${JSON.stringify(c)}`);
});

await step('incremental pull is empty when nothing changed: the mirror does not churn versions', async () => {
  // Each pull re-mirrors Moodle first; if that rewrote unchanged rows, they would show up here.
  const r = await call('GET', `/sync/pull?since=${encodeURIComponent(s.cursor)}`, { token: s.token });
  assert.equal(r.status, 200);
  const later = await call('GET', `/sync/pull?since=${encodeURIComponent(new Date().toISOString())}`, { token: s.token });
  const laterTotal = Object.values(count(later.body)).reduce((a, b) => a + b, 0);
  assert.equal(laterTotal, 0, `pull since now should be empty, got ${JSON.stringify(count(later.body))}`);
});

await step('push: offline-created personal event (accented text) is created in Moodle', async () => {
  s.eventId = randomUUID();
  s.eventChange = { entity: 'calendar_event', id: s.eventId, op: 'upsert', baseVersion: null,
    data: { name: 'Révision — Génie Logiciel', description: 'Préparer l’examen', timeStart: new Date(Date.now() + 86400e3).toISOString(), timeDuration: 3600 } };
  const r = await call('POST', '/sync/push', { token: s.token, body: { changes: [s.eventChange] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const res = r.body.results[0];
  assert.equal(res.status, 'applied', JSON.stringify(res));
  assert.ok(res.serverId > 0, 'expected a Moodle event id');
  s.eventServerId = res.serverId;
  s.eventVersion = res.version;
});

await step('S7: replaying the identical push (response lost) is a no-op: same Moodle id, same version', async () => {
  const r = await call('POST', '/sync/push', { token: s.token, body: { changes: [s.eventChange] } });
  const res = r.body.results[0];
  assert.equal(res.status, 'applied', JSON.stringify(res));
  assert.equal(res.serverId, s.eventServerId, 'replay must not recreate the Moodle event');
  assert.equal(res.version, s.eventVersion, 'replay must not bump the version');
  const pull = await call('GET', '/sync/pull', { token: s.token });
  const mine = pull.body.changes.calendar_event.filter((e) => e.data.name === 'Révision — Génie Logiciel');
  assert.equal(mine.length, 1, `expected exactly one event, got ${mine.length}`);
  assert.equal(mine[0].data.serverId, s.eventServerId);
});

await step('S12: pushing with a stale baseVersion on a server-owned entity -> conflict + server copy', async () => {
  const r = await call('POST', '/sync/push', {
    token: s.token,
    body: { changes: [{ entity: 'calendar_event', id: s.eventId, op: 'upsert', baseVersion: '2000-01-01T00:00:00.000Z',
      data: { name: 'Version locale divergente', description: '', timeStart: new Date().toISOString(), timeDuration: 0 } }] },
  });
  const res = r.body.results[0];
  assert.equal(res.status, 'conflict', JSON.stringify(res));
  assert.equal(res.serverCopy.data.name, 'Révision — Génie Logiciel');
  assert.match(res.message, /server version was kept/);
});

await step('push: draft submission with accented text reaches Moodle', async () => {
  s.subId = randomUUID();
  const r = await call('POST', '/sync/push', {
    token: s.token,
    body: { changes: [{ entity: 'assignment_submission', id: s.subId, op: 'upsert', baseVersion: null,
      data: { assignmentId: s.assignment.id, state: 'DRAFT', submissionText: '<p>Brouillon rédigé hors ligne — « heuristiques »</p>' } }] },
  });
  const res = r.body.results[0];
  assert.equal(res.status, 'applied', JSON.stringify(res));
  assert.ok(res.serverId > 0);
});

await step('push: submit for grading; pull shows SUBMITTED with the same id', async () => {
  const r = await call('POST', '/sync/push', {
    token: s.token,
    body: { changes: [{ entity: 'assignment_submission', id: s.subId, op: 'upsert', baseVersion: null,
      data: { assignmentId: s.assignment.id, state: 'SUBMITTED', submissionText: '<p>Version finale — « heuristiques »</p>' } }] },
  });
  assert.equal(r.body.results[0].status, 'applied', JSON.stringify(r.body.results[0]));
  const pull = await call('GET', '/sync/pull', { token: s.token });
  const sub = pull.body.changes.assignment_submission.find((x) => x.id === s.subId);
  assert.ok(sub, 'submission missing from pull');
  assert.equal(sub.data.state, 'SUBMITTED');
  assert.match(sub.data.submissionText, /Version finale — « heuristiques »/);
  assert.equal(pull.body.liveIds.assignment_submission.filter((id) => id === s.subId).length, 1);
});

await step('S9: chat message pushed offline is stored once even if replayed', async () => {
  const id = randomUUID();
  const change = { entity: 'chat_message', id, op: 'upsert', baseVersion: null,
    data: { conversationKey: 'dm:2:4', recipientMoodleUserId: 2, body: 'Bonjour Monsieur, une question sur le TP1 ?' } };
  const a = await call('POST', '/sync/push', { token: s.token, body: { changes: [change] } });
  const b = await call('POST', '/sync/push', { token: s.token, body: { changes: [change] } });
  assert.equal(a.body.results[0].status, 'applied');
  assert.equal(b.body.results[0].status, 'applied');
  const pull = await call('GET', '/sync/pull', { token: s.token });
  const mine = pull.body.changes.chat_message.filter((m) => m.id === id);
  assert.equal(mine.length, 1);
  // The server derives the conversation from sender + recipient; a wrong client
  // key ('dm:2:4' here) must not split the conversation (the reply would land elsewhere).
  const me = mine[0].data.senderMoodleUserId;
  assert.equal(mine[0].data.conversationKey, `dm:${Math.min(me, 2)}:${Math.max(me, 2)}`);
});

await step('push: deleting the personal event removes it from Moodle and central', async () => {
  const pull = await call('GET', '/sync/pull', { token: s.token });
  const ev = pull.body.changes.calendar_event.find((e) => e.id === s.eventId);
  const r = await call('POST', '/sync/push', {
    token: s.token,
    body: { changes: [{ entity: 'calendar_event', id: s.eventId, op: 'delete', baseVersion: ev.version, data: null }] },
  });
  assert.equal(r.body.results[0].status, 'applied', JSON.stringify(r.body.results[0]));
  const after = await call('GET', '/sync/pull', { token: s.token });
  assert.ok(!after.body.liveIds.calendar_event.includes(s.eventId));
});

await step('a revoked device can no longer sync', async () => {
  const login = await call('POST', '/auth/login', { body: STUDENT });
  const del = await call('DELETE', `/auth/devices/${s.deviceId}`, { token: login.body.accessToken });
  assert.equal(del.status, 204);
  const r = await call('POST', '/auth/devices/token', { body: { deviceToken: s.deviceToken } });
  assert.equal(r.status, 401);
});

console.log(failures ? `\n${failures} step(s) failed` : '\nAll Phase 3 central e2e steps passed');
process.exit(failures ? 1 : 0);
